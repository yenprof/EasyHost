import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import type { AppSettings, LogEntry, ManagedServer, ServerKind, ServerSnapshot } from "./types.js";
import { assertInsideFolder, resolveInsideFolder } from "./security.js";
import { assertStaticAssetsExist, getStaticBasePath, inspectProjectFolder } from "./project-inspection.js";

interface RuntimeState {
  server: ManagedServer;
  process: ChildProcess | null;
  status: "running" | "stopped" | "error";
  startedAt: number | null;
  requestCount: number;
  cpuPercent: number | null;
  memoryBytes: number | null;
  error?: string;
  exposed: boolean;
  stopHttp?: () => Promise<void>;
}

export class ServerManager extends EventEmitter {
  private readonly runtime = new Map<string, RuntimeState>();
  private servers: ManagedServer[];
  private settings: AppSettings;

  constructor(servers: ManagedServer[], settings: AppSettings) {
    super();
    this.servers = servers.map((server) => ({ ...server }));
    this.settings = settings;
    for (const server of this.servers) this.runtime.set(server.id, this.makeRuntime(server));
  }

  setSettings(settings: AppSettings): void { this.settings = settings; }
  setProcessMetrics(metrics: Map<number, { cpuPercent: number; memoryBytes: number }>): void {
    for (const state of this.runtime.values()) {
      const metric = state.process?.pid ? metrics.get(state.process.pid) : undefined;
      state.cpuPercent = metric?.cpuPercent ?? null;
      state.memoryBytes = metric?.memoryBytes ?? null;
    }
    this.emit("change");
  }
  list(): ServerSnapshot[] {
    return this.servers.map((server) => {
      const state = this.runtime.get(server.id)!;
      return {
        ...server,
        status: state.status,
        pid: state.process?.pid ?? (server.type === "static" && state.status === "running" ? process.pid : null),
        cpuPercent: state.cpuPercent,
        memoryBytes: state.memoryBytes,
        startedAt: state.startedAt,
        uptimeSeconds: state.startedAt ? Math.floor((Date.now() - state.startedAt) / 1000) : 0,
        requestCount: state.requestCount,
        ...(state.error ? { error: state.error } : {})
      };
    });
  }
  get(id: string): ManagedServer | undefined { return this.servers.find((server) => server.id === id); }
  add(server: Omit<ManagedServer, "id">): ManagedServer {
    this.assertSavedLimit(this.servers.length + 1);
    this.assertValidServer(server);
    this.assertPortAvailable(server.ip, server.port);
    const created = { ...server, id: crypto.randomUUID() };
    this.servers.push(created);
    this.runtime.set(created.id, this.makeRuntime(created));
    this.emit("change");
    return created;
  }
  update(id: string, input: Omit<ManagedServer, "id">): ManagedServer {
    const current = this.get(id);
    if (!current) throw new Error("Server not found. Refresh the page and try again.");
    if (this.runtime.get(id)?.status === "running") throw new Error("Stop this server before editing its settings.");
    this.assertValidServer(input);
    this.assertPortAvailable(input.ip, input.port, id);
    const updated = { ...input, id };
    this.servers = this.servers.map((server) => server.id === id ? updated : server);
    this.runtime.set(id, this.makeRuntime(updated));
    this.emit("change");
    return updated;
  }
  duplicate(id: string): ManagedServer {
    const original = this.get(id);
    if (!original) throw new Error("Server not found. Refresh the page and try again.");
    let port = original.port + 1;
    while (port < 65536 && this.servers.some((server) => server.ip === original.ip && server.port === port)) port++;
    if (port > 65535) throw new Error("No free port is available to duplicate this server.");
    return this.add({ ...original, name: `${original.name} copy`, port });
  }
  delete(id: string): void {
    if (!this.get(id)) throw new Error("Server not found. Refresh the page and try again.");
    if (this.runtime.get(id)?.status === "running") throw new Error("Stop this server before deleting it.");
    this.servers = this.servers.filter((server) => server.id !== id);
    this.runtime.delete(id);
    this.emit("change");
  }
  replaceSavedServers(servers: ManagedServer[]): void { this.servers = servers; }
  async start(id: string, expose = false): Promise<ServerSnapshot> {
    const state = this.runtime.get(id);
    if (!state) throw new Error("Server not found. Refresh the page and try again.");
    if (state.status === "running") return this.list().find((server) => server.id === id)!;
    if (this.list().filter((server) => server.status === "running").length >= this.settings.maxRunningServers) {
      throw new Error(`Running server limit (${this.settings.maxRunningServers}) reached. Stop a server or raise the limit in Settings.`);
    }
    const server = state.server;
    await assertFolder(server.folder);
    if (server.type === "static") await assertStaticFolderReady(server.folder);
    this.assertPortAvailable(server.ip, server.port, id);
    await assertSystemPortAvailable(server.ip, server.port);
    state.error = undefined;
    state.exposed = expose;
    const host = expose ? "0.0.0.0" : server.ip;

    if (server.type === "static") {
      await this.startStatic(state, host);
    } else {
      const { executable, args } = buildCommand(server, host);
      const child = spawn(executable, args, {
        cwd: server.folder,
        env: { ...process.env, ...server.env, PORT: String(server.port), HOST: host },
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"]
      });
      state.process = child;
      child.stdout?.on("data", (chunk: Buffer) => this.log(state, "stdout", chunk));
      child.stderr?.on("data", (chunk: Buffer) => this.log(state, "stderr", chunk));
      child.on("error", (error) => {
        state.status = "error";
        state.error = `Could not launch ${executable}: ${error.message}. Check that it is installed and available on PATH.`;
        state.process = null;
        state.cpuPercent = null;
        state.memoryBytes = null;
        this.log(state, "system", state.error);
        this.emit("change");
      });
      child.on("exit", (code, signal) => {
        const stopping = state.status === "stopped";
        state.status = code === 0 || state.status === "stopped" ? "stopped" : "error";
        state.process = null;
        state.startedAt = null;
        state.cpuPercent = null;
        state.memoryBytes = null;
        if (state.status === "error") state.error = `Process exited (${signal ? `signal ${signal}` : `code ${code}`}). Check its logs and command configuration.`;
        if (!stopping) this.log(state, "system", state.error ?? "Server stopped.");
        this.emit("change");
      });
      await waitForSpawn(child, executable);
      if (child.exitCode !== null) {
        state.status = child.exitCode === 0 ? "stopped" : "error";
        state.process = null;
        state.startedAt = null;
        throw new Error(state.error ?? `Process exited with code ${child.exitCode} during startup. Check its logs and command configuration.`);
      }
      state.status = "running";
      state.startedAt = Date.now();
      this.log(state, "system", `Started on ${host}:${server.port}.`);
    }
    this.emit("change");
    return this.list().find((server) => server.id === id)!;
  }
  async stop(id: string): Promise<ServerSnapshot> {
    const state = this.runtime.get(id);
    if (!state) throw new Error("Server not found. Refresh the page and try again.");
    if (state.status === "running") {
      state.status = "stopped";
      if (state.stopHttp) {
        const close = state.stopHttp;
        state.stopHttp = undefined;
        await close();
      }
      if (state.process && state.process.exitCode === null) {
        const child = state.process;
        await terminateChild(child);
      }
      state.process = null;
      state.startedAt = null;
      state.cpuPercent = null;
      state.memoryBytes = null;
      this.log(state, "system", "Server stopped.");
      this.emit("change");
    }
    return this.list().find((server) => server.id === id)!;
  }
  async restart(id: string, expose = false): Promise<ServerSnapshot> {
    await this.stop(id);
    return this.start(id, expose);
  }
  async stopAll(): Promise<void> { await Promise.all(this.list().map((server) => this.stop(server.id))); }
  logs(serverId?: string): LogEntry[] {
    return (this.logBuffer.get(serverId ?? "") ?? (serverId ? [] : this.allLogs)).slice(-1000);
  }

  private readonly allLogs: LogEntry[] = [];
  private readonly logBuffer = new Map<string, LogEntry[]>();
  private log(state: RuntimeState, stream: LogEntry["stream"], chunk: Buffer | string): void {
    const lines = chunk.toString().split(/\r?\n/).filter(Boolean);
    for (const message of lines) {
      const entry: LogEntry = { serverId: state.server.id, serverName: state.server.name, timestamp: Date.now(), stream, message };
      this.allLogs.push(entry);
      if (this.allLogs.length > 2000) this.allLogs.shift();
      const entries = this.logBuffer.get(state.server.id) ?? [];
      entries.push(entry);
      if (entries.length > 1000) entries.shift();
      this.logBuffer.set(state.server.id, entries);
      this.emit("log", entry);
    }
  }
  private makeRuntime(server: ManagedServer): RuntimeState {
    return { server, process: null, status: "stopped", startedAt: null, requestCount: 0, cpuPercent: null, memoryBytes: null, exposed: false };
  }
  private assertSavedLimit(count: number): void {
    if (count > this.settings.maxSavedServers) throw new Error(`Saved server limit (${this.settings.maxSavedServers}) reached. Raise the limit in Settings or remove a server.`);
  }
  private assertValidServer(server: Omit<ManagedServer, "id">): void {
    if (!server.name.trim()) throw new Error("Enter a name for this server.");
    if (!path.isAbsolute(server.folder)) throw new Error("Choose an absolute folder path for the server.");
    if (!Number.isInteger(server.port) || server.port < 1 || server.port > 65535) throw new Error("Port must be a whole number from 1 to 65535.");
    if (!isValidIp(server.ip)) throw new Error("Enter a valid IPv4 or IPv6 address.");
    if (!["static", "node", "php", "python", "custom"].includes(server.type)) throw new Error("Choose a supported server type.");
    for (const [key, value] of Object.entries(server.env)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`Environment variable "${key}" has an invalid name.`);
      if (typeof value !== "string") throw new Error(`Environment variable "${key}" must have a text value.`);
    }
    if (server.type === "custom" && (!server.command?.trim() || (server.args && !Array.isArray(server.args)))) {
      throw new Error("Custom servers need a command and an argument list. Enter each argument separately.");
    }
    if (server.type === "node" && !server.args?.length) throw new Error("Enter the Node script path in Arguments, for example: server.js.");
    if (server.type === "python" && !server.args?.length) throw new Error("Enter a Python script path in Arguments, for example: app.py.");
  }
  private assertPortAvailable(ip: string, port: number, exceptId?: string): void {
    const conflict = this.servers.find((server) => server.id !== exceptId && server.port === port && addressesConflict(server.ip, ip));
    if (conflict) throw new Error(`Port ${port} is already assigned to "${conflict.name}". Choose another port.`);
  }
  private async startStatic(state: RuntimeState, host: string): Promise<void> {
    const http = await import("node:http");
    const root = await fs.realpath(state.server.folder);
    const realIndex = await fs.realpath(path.join(root, "index.html"));
    assertInsideFolder(root, realIndex);
    const indexHtml = await fs.readFile(realIndex, "utf8");
    const basePath = getStaticBasePath(indexHtml);
    const server = http.createServer(async (req, res) => {
      state.requestCount++;
      try {
        const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
        if (basePath && (pathname === "/" || pathname === basePath.slice(0, -1))) {
          res.writeHead(302, { Location: basePath, "X-Content-Type-Options": "nosniff" });
          res.end();
          return;
        }
        const mappedPath = basePath && pathname.startsWith(basePath)
          ? `/${pathname.slice(basePath.length)}`
          : pathname;
        const filePath = resolveInsideFolder(root, mappedPath === "/" ? "/index.html" : mappedPath);
        let realFilePath: string;
        try {
          realFilePath = await fs.realpath(filePath);
        } catch (error) {
          if (!hasErrorCode(error, "ENOENT") || path.extname(mappedPath)) throw error;
          realFilePath = await fs.realpath(path.join(root, "index.html"));
        }
        assertInsideFolder(root, realFilePath);
        const stat = await fs.stat(realFilePath);
        if (!stat.isFile()) throw new Error("The requested path is not a file.");
        const stream = (await import("node:fs")).createReadStream(realFilePath);
        res.writeHead(200, { "Content-Type": contentType(realFilePath), "Content-Length": stat.size, "X-Content-Type-Options": "nosniff" });
        stream.on("error", () => { if (!res.headersSent) res.writeHead(500); res.end(); });
        stream.pipe(res);
      } catch {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" });
        res.end("File not found. Check the selected build folder and the project's asset base path.");
      }
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(state.server.port, host, resolve);
    });
    state.stopHttp = () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    state.status = "running";
    state.startedAt = Date.now();
    this.log(state, "system", `Static server listening on ${host}:${state.server.port}.`);
  }
}

export function buildCommand(server: ManagedServer, host: string): { executable: string; args: string[] } {
  switch (server.type) {
    case "node": return { executable: process.execPath, args: [...(server.args ?? [])] };
    case "python": return { executable: process.platform === "win32" ? "python" : "python3", args: [...(server.args ?? [])] };
    case "php": return { executable: "php", args: ["-S", `${host}:${server.port}`, ...(server.args ?? [])] };
    case "custom": return { executable: server.command!, args: [...(server.args ?? [])] };
    case "static": throw new Error("Static servers do not use a child process.");
  }
}

export function isValidIp(value: string): boolean {
  return net.isIP(value) !== 0;
}

export function parseEnvText(value: unknown): Record<string, string> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Environment variables must be a key/value object.");
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
    if (typeof entry !== "string") throw new Error(`Environment variable "${key}" must have a text value.`);
    return [key, entry];
  }));
}

async function assertFolder(folder: string): Promise<void> {
  let stat;
  try { stat = await fs.stat(folder); }
  catch { throw new Error(`Folder "${folder}" does not exist. Choose an existing server folder.`); }
  if (!stat.isDirectory()) throw new Error(`"${folder}" is not a folder. Choose a directory for this server.`);
}

export async function assertStaticFolderReady(folder: string): Promise<void> {
  const inspection = await inspectProjectFolder(folder);
  if (inspection.entrypoint === "source" || inspection.entrypoint === "missing") {
    throw new Error(inspection.summary);
  }
  const root = await fs.realpath(folder);
  const realIndex = await fs.realpath(path.join(root, "index.html"));
  assertInsideFolder(root, realIndex);
  const html = await fs.readFile(realIndex, "utf8");
  await assertStaticAssetsExist(root, html, inspection.basePath);
}

function waitForSpawn(child: ChildProcess, executable: string): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once("spawn", () => resolve());
    child.once("error", (error) => reject(new Error(`Could not start "${executable}". Install it or check the command name and PATH. ${error.message}`)));
  });
}

function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function terminateChild(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.killed) { resolve(); return; }
    const timeout = setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
    }, 5000);
    child.once("exit", () => { clearTimeout(timeout); resolve(); });
    child.kill("SIGTERM");
  });
}

function contentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8", ".woff": "font/woff", ".woff2": "font/woff2"
  };
  return types[ext] ?? "application/octet-stream";
}

function addressesConflict(first: string, second: string): boolean {
  if (first === second || first === "0.0.0.0" || second === "0.0.0.0" || first === "::" || second === "::") return true;
  return false;
}

function assertSystemPortAvailable(host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        reject(new Error(`Port ${port} is already in use. Choose another port or use Suggest in the server form.`));
      } else if (error.code === "EADDRNOTAVAIL") {
        reject(new Error(`Address ${host} is not available on this machine. Choose a detected address or 127.0.0.1.`));
      } else {
        reject(new Error(`Could not check ${host}:${port}: ${error.message}`));
      }
    });
    probe.listen(port, host, () => probe.close((error) => {
      if (error) reject(new Error(`Could not release port ${port} after checking it: ${error.message}`));
      else resolve();
    }));
  });
}
