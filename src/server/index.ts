import express, { type ErrorRequestHandler } from "express";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { WebSocket, WebSocketServer } from "ws";
import { ServerManager, parseEnvText } from "./manager.js";
import { inspectProjectFolder } from "./project-inspection.js";
import { localRequestGuard, isAllowedOrigin, isLocalHostHeader } from "./security.js";
import { loadState, saveState, validateSettings } from "./state.js";
import { collectDeviceStats, collectProcessMetrics } from "./stats.js";
import type { ManagedServer, ServerKind } from "./types.js";

const port = readPort(process.env.DASHBOARD_PORT);
const startupState = await loadState();
const manager = new ServerManager(startupState.servers, startupState.settings);
const app = express();
const httpServer = http.createServer(app);

app.disable("x-powered-by");
app.use(localRequestGuard);
app.use(express.json({ limit: "64kb" }));
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.post("/api/projects/inspect", asyncRoute(async (req, res) => {
  const folder = typeof req.body?.folder === "string" ? req.body.folder.trim() : "";
  if (!folder) throw new Error("Enter a project folder path to inspect.");
  res.json(await inspectProjectFolder(folder));
}));
app.post("/api/projects/select", asyncRoute(async (_req, res) => {
  res.json({ folder: await selectProjectFolder() });
}));
app.post("/api/projects/open", asyncRoute(async (req, res) => {
  const folder = typeof req.body?.folder === "string" ? req.body.folder.trim() : "";
  if (!folder) throw new Error("Enter a project folder to open.");
  await openProjectFolder(folder);
  res.status(204).send();
}));
app.get("/api/servers", (_req, res) => res.json(manager.list()));
app.get("/api/logs", (req, res) => {
  const serverId = typeof req.query.serverId === "string" ? req.query.serverId : undefined;
  const entries = manager.logs(serverId);
  res.json(entries.filter((entry) => !req.query.search || entry.message.toLowerCase().includes(String(req.query.search).toLowerCase())));
});
app.get("/api/settings", (_req, res) => res.json(startupState.settings));
app.put("/api/settings", asyncRoute(async (req, res) => {
  const settings = validateSettings(req.body);
  startupState.settings = settings;
  manager.setSettings(settings);
  await persist();
  res.json(settings);
}));
app.get("/api/network", asyncRoute(async (_req, res) => {
  const interfaces = await import("node:os").then(({ networkInterfaces }) => networkInterfaces());
  const addresses = Object.values(interfaces).flatMap((items) => items ?? [])
    .filter((item) => !item.internal && item.family === "IPv4")
    .map((item) => item.address);
  res.json([...new Set(["127.0.0.1", ...addresses])]);
}));
app.get("/api/ports/suggest", asyncRoute(async (req, res) => {
  const requested = Number(req.query.port ?? 3000);
  const ip = typeof req.query.ip === "string" ? req.query.ip : "127.0.0.1";
  if (!Number.isInteger(requested) || requested < 1 || requested > 65535) throw new Error("Enter a starting port from 1 to 65535.");
  for (let candidate = requested; candidate <= 65535; candidate++) {
    const alreadyAssigned = manager.list().some((server) => server.ip === ip && server.port === candidate);
    if (!alreadyAssigned && await isPortFree(ip, candidate)) { res.json({ port: candidate }); return; }
  }
  throw new Error(`No free port was found at or above ${requested}. Try a lower starting port.`);
}));
app.get("/api/stats", asyncRoute(async (_req, res) => { res.json(await collectDeviceStats()); }));
app.post("/api/servers", asyncRoute(async (req, res) => {
  const server = parseServer(req.body);
  const created = manager.add(server);
  await persist();
  res.status(201).json(created);
}));
app.put("/api/servers/:id", asyncRoute(async (req, res) => {
  const server = parseServer(req.body);
  const updated = manager.update(requiredId(req), server);
  await persist();
  res.json(updated);
}));
app.post("/api/servers/:id/duplicate", asyncRoute(async (req, res) => {
  const duplicated = manager.duplicate(requiredId(req));
  await persist();
  res.status(201).json(duplicated);
}));
app.delete("/api/servers/:id", asyncRoute(async (req, res) => {
  if (req.body?.confirmed !== true) throw new Error("Confirm deletion before removing this server.");
  manager.delete(requiredId(req));
  await persist();
  res.status(204).end();
}));
for (const action of ["start", "stop", "restart"] as const) {
  app.post(`/api/servers/:id/${action}`, asyncRoute(async (req, res) => {
    const server = manager.get(requiredId(req));
    if (!server) throw new Error("Server not found. Refresh the page and try again.");
    if (action !== "stop") {
      if (server.type === "custom" && req.body?.confirmedCustom !== true) {
        throw new Error("Confirm that you trust this custom command before running it.");
      }
      if ((!isLoopbackAddress(server.ip) || req.body?.expose === true) && req.body?.confirmedExposure !== true) {
        throw new Error("Confirm network exposure before starting this server. Devices on your network may be able to connect.");
      }
    }
    const result = action === "stop"
      ? await manager.stop(server.id)
      : action === "restart"
        ? await manager.restart(server.id, req.body?.expose === true)
        : await manager.start(server.id, req.body?.expose === true);
    res.json(result);
  }));
}
app.post("/api/servers/start-all", asyncRoute(async (_req, res) => {
  const results = [];
  for (const server of manager.list()) {
    if (server.type === "custom") {
      results.push({ id: server.id, error: "Custom command needs separate confirmation. Start it individually." });
      continue;
    }
    if (!isLoopbackAddress(server.ip)) {
      results.push({ id: server.id, error: "Network binding needs confirmation. Start this server individually." });
      continue;
    }
    try { results.push(await manager.start(server.id)); }
    catch (error) { results.push({ id: server.id, error: errorMessage(error) }); }
  }
  res.json(results);
}));
app.post("/api/servers/stop-all", asyncRoute(async (_req, res) => {
  await manager.stopAll();
  res.json({ stopped: true });
}));
app.post("/api/servers/restart-all", asyncRoute(async (_req, res) => {
  const results = [];
  for (const server of manager.list().filter((item) => item.status === "running")) {
    if (server.type === "custom") {
      results.push({ id: server.id, error: "Custom command needs separate confirmation. Restart it individually." });
      continue;
    }
    if (!isLoopbackAddress(server.ip)) {
      results.push({ id: server.id, error: "Network binding needs confirmation. Restart this server individually." });
      continue;
    }
    try { results.push(await manager.restart(server.id)); }
    catch (error) { results.push({ id: server.id, error: errorMessage(error) }); }
  }
  res.json(results);
}));

const clientBuild = process.env.EASYHOST_WEB_ROOT?.trim()
  ? path.resolve(process.env.EASYHOST_WEB_ROOT)
  : path.join(process.cwd(), "dist");
app.use(express.static(clientBuild));
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/") || req.path === "/ws") { next(); return; }
  res.sendFile(path.join(clientBuild, "index.html"), (error) => { if (error) next(error); });
});

const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  const message = errorMessage(error);
  res.status(400).json({ error: message });
};
app.use(errorHandler);

const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
httpServer.on("upgrade", (request, socket, head) => {
  const origin = request.headers.origin;
  if (!isLocalHostHeader(request.headers.host) || !origin || !isAllowedOrigin(origin) || request.url !== "/ws") {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }
  webSocketServer.handleUpgrade(request, socket, head, (client) => webSocketServer.emit("connection", client, request));
});
webSocketServer.on("connection", (client) => {
  client.send(JSON.stringify({ type: "servers", data: manager.list() }));
  manager.on("log", onLog);
  manager.on("change", onChange);
  client.on("close", () => {
    manager.off("log", onLog);
    manager.off("change", onChange);
  });
  function onLog(data: unknown): void { send(client, { type: "log", data }); }
  function onChange(): void { send(client, { type: "servers", data: manager.list() }); }
});

let statsCollectionInProgress = false;
const statsTimer = setInterval(async () => {
  if (webSocketServer.clients.size === 0 || statsCollectionInProgress) return;
  statsCollectionInProgress = true;
  try {
    const stats = await collectDeviceStats();
    try {
      const pids = manager.list().filter((server) => server.status === "running" && server.type !== "static" && server.pid !== null)
        .map((server) => server.pid!);
      if (pids.length) manager.setProcessMetrics(await collectProcessMetrics(pids));
    } catch (error) {
      console.error(`Per-server process stats unavailable: ${errorMessage(error)}`);
    }
    for (const client of webSocketServer.clients) send(client, { type: "stats", data: stats });
  } catch (error) {
    console.error(`Device stats unavailable: ${errorMessage(error)}`);
  } finally {
    statsCollectionInProgress = false;
  }
}, 5000);
statsTimer.unref();

httpServer.listen(port, "127.0.0.1", async () => {
  const address = httpServer.address();
  const listeningPort = address && typeof address !== "string" ? address.port : port;
  console.log(`EasyHost is available at http://127.0.0.1:${listeningPort}`);
  for (const server of manager.list().filter((item) => item.autoStart)) {
    if (server.type === "custom") {
      console.warn(`Auto-start skipped for "${server.name}": custom commands require confirmation.`);
      continue;
    }
    if (!isLoopbackAddress(server.ip)) {
      console.warn(`Auto-start skipped for "${server.name}": network binding requires confirmation.`);
      continue;
    }
    try { await manager.start(server.id); }
    catch (error) { console.error(`Could not auto-start "${server.name}": ${errorMessage(error)}`); }
  }
});

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
async function shutdown(): Promise<void> {
  clearInterval(statsTimer);
  await manager.stopAll();
  webSocketServer.close();
  httpServer.close(() => process.exit(0));
}

async function persist(): Promise<void> {
  startupState.servers = manager.list().map(({ status: _status, pid: _pid, cpuPercent: _cpu, memoryBytes: _memory, startedAt: _startedAt, uptimeSeconds: _uptime, requestCount: _requests, error: _error, ...server }) => server);
  await saveState(startupState);
}

function parseServer(value: unknown): Omit<ManagedServer, "id"> {
  if (!value || typeof value !== "object") throw new Error("Server settings must be an object.");
  const input = value as Record<string, unknown>;
  const requiredText = (key: string): string => {
    const item = input[key];
    if (typeof item !== "string") throw new Error(`${key} must be text.`);
    return item.trim();
  };
  const type = requiredText("type") as ServerKind;
  const port = Number(input.port);
  if (!Number.isInteger(port)) throw new Error("Port must be a whole number.");
  if (!Array.isArray(input.tags) || !input.tags.every((tag) => typeof tag === "string")) throw new Error("Tags must be a list of text values.");
  if (input.args !== undefined && (!Array.isArray(input.args) || !input.args.every((arg) => typeof arg === "string"))) throw new Error("Enter each command argument as a separate text value.");
  if (input.autoStart !== undefined && typeof input.autoStart !== "boolean") throw new Error("Auto-start must be enabled or disabled.");
  return {
    name: requiredText("name"),
    folder: requiredText("folder"),
    type,
    ip: requiredText("ip"),
    port,
    env: parseEnvText(input.env),
    autoStart: input.autoStart === true,
    tags: input.tags.map((tag) => (tag as string).trim()).filter(Boolean),
    ...(typeof input.command === "string" ? { command: input.command.trim() } : {}),
    ...(input.args ? { args: input.args as string[] } : {})
  };
}

function asyncRoute(handler: (req: express.Request, res: express.Response) => Promise<void>): express.RequestHandler {
  return (req, res, next) => { void handler(req, res).catch(next); };
}

function selectProjectFolder(): Promise<string | null> {
  if (process.platform !== "win32") {
    throw new Error("Native folder selection is currently available in the Windows desktop app.");
  }
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
    "$dialog.Description = 'Select a project folder'",
    "$dialog.ShowNewFolderButton = $false",
    "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }"
  ].join("; ");
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-STA", "-NonInteractive", "-Command", script], {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    let errorOutput = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { errorOutput += chunk.toString(); });
    child.once("error", (error) => reject(new Error(`Could not open the folder picker: ${error.message}`)));
    child.once("close", (code) => {
      if (code !== 0) reject(new Error(errorOutput.trim() || "Could not open the folder picker."));
      else resolve(output.trim() || null);
    });
  });
}

function openProjectFolder(folder: string): Promise<void> {
  if (process.platform !== "win32") {
    throw new Error("Opening folders in File Explorer is currently available in the Windows desktop app.");
  }
  return new Promise((resolve, reject) => {
    const child = spawn("explorer.exe", [`/select,${folder}`], { shell: false, windowsHide: true });
    child.once("error", (error) => reject(new Error(`Could not open File Explorer: ${error.message}`)));
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error("Could not open File Explorer."));
    });
  });
}
function readPort(value: string | undefined): number {
  const parsed = Number(value ?? "3210");
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) throw new Error("DASHBOARD_PORT must be a whole number from 1 to 65535.");
  return parsed;
}
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : "Unexpected error. Check the application logs for details."; }
function requiredId(req: express.Request): string {
  const id = req.params.id;
  if (typeof id !== "string" || !id) throw new Error("Server id is missing. Refresh the page and try again.");
  return id;
}
function send(client: WebSocket, message: unknown): void {
  if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(message));
}
function isLoopbackAddress(value: string): boolean {
  return value === "127.0.0.1" || value === "::1" || value.toLowerCase() === "localhost";
}
function isPortFree(host: string, portNumber: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = http.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(portNumber, host, () => probe.close((error) => resolve(!error)));
  });
}
