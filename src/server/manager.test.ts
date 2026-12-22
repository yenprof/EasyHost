import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assertStaticFolderReady, buildCommand, ServerManager } from "./manager.js";
import { getStaticBasePath, inspectProjectFolder } from "./project-inspection.js";
import { DEFAULT_SETTINGS } from "./types.js";
import type { ManagedServer } from "./types.js";

const server: ManagedServer = {
  id: "test",
  name: "Test server",
  folder: "C:\\projects\\site",
  type: "custom",
  ip: "127.0.0.1",
  port: 3000,
  env: {},
  autoStart: false,
  tags: [],
  command: "node",
  args: ["server.js", "--label", "two words; not a shell command"]
};

describe("process command construction", () => {
  it("keeps custom arguments separate and never enables a shell", () => {
    expect(buildCommand(server, "127.0.0.1")).toEqual({
      executable: "node",
      args: ["server.js", "--label", "two words; not a shell command"]
    });
  });

  it("passes the selected binding address to PHP without shell concatenation", () => {
    expect(buildCommand({ ...server, type: "php", args: ["router.php"] }, "0.0.0.0")).toEqual({
      executable: "php",
      args: ["-S", "0.0.0.0:3000", "router.php"]
    });
  });
});

describe("static folder preflight", () => {
  it("directs uncompiled Vite entries to an existing dist folder", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "easyhost-static-"));
    try {
      await fs.writeFile(path.join(root, "index.html"), '<script type="module" src="/src/main.tsx"></script>');
      await fs.mkdir(path.join(root, "dist"));
      await fs.writeFile(path.join(root, "dist", "index.html"), '<script type="module" src="./assets/app.js"></script>');

      await expect(assertStaticFolderReady(root)).rejects.toThrow(
        `source entry "/src/main.tsx" cannot run as static files. A built site is ready at "${path.join(root, "dist")}".`
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("accepts a built static index and recommends existing output when root index is missing", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "easyhost-static-"));
    try {
      await fs.mkdir(path.join(root, "dist"));
      await fs.writeFile(path.join(root, "dist", "index.html"), "<main>Built site</main>");
      await expect(assertStaticFolderReady(path.join(root, "dist"))).resolves.toBeUndefined();
      await expect(assertStaticFolderReady(root)).rejects.toThrow("A built site exists at");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("explains how to prepare a static folder when no index or build exists", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "easyhost-static-"));
    try {
      await expect(assertStaticFolderReady(root)).rejects.toThrow("No index.html or common build output was found.");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("reports missing built assets before a static server can show a blank page", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "easyhost-assets-"));
    try {
      await fs.writeFile(path.join(root, "index.html"), '<script type="module" src="/assets/missing.js"></script>');
      await expect(assertStaticFolderReady(root)).rejects.toThrow(
        'The built page references missing file "/assets/missing.js". Rebuild the project'
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("detects Vite source folders and recommends a built output with its base path", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "easyhost-project-"));
    try {
      await fs.mkdir(path.join(root, "dist", "assets"), { recursive: true });
      await fs.writeFile(path.join(root, "package.json"), JSON.stringify({
        name: "figma-make-app",
        devDependencies: { vite: "^6.0.0" },
        scripts: { build: "vite build" }
      }));
      await fs.writeFile(path.join(root, "index.html"), '<script type="module" src="/src/main.tsx"></script>');
      await fs.writeFile(path.join(root, "dist", "index.html"), '<script type="module" src="/Portfolio/assets/app.js"></script>');
      await fs.writeFile(path.join(root, "dist", "assets", "app.js"), "console.log('built');");

      const result = await inspectProjectFolder(root);
      expect(result.framework).toBe("Vite");
      expect(result.entrypoint).toBe("source");
      expect(result.projectName).toBe("Figma Make App");
      expect(result.recommendation?.folder).toBe(path.join(root, "dist"));
      expect(result.basePath).toBe("/Portfolio/");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("serves builds with a non-root asset base by redirecting and mapping asset requests", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "easyhost-base-"));
    const port = await findFreePort();
    const staticServer: ManagedServer = {
      ...server,
      id: "static-base",
      name: "Static base test",
      folder: path.join(root, "dist"),
      type: "static",
      port,
      command: undefined,
      args: undefined
    };
    const manager = new ServerManager([staticServer], DEFAULT_SETTINGS);
    try {
      await fs.mkdir(path.join(root, "dist", "assets"), { recursive: true });
      await fs.writeFile(path.join(root, "dist", "index.html"), '<script type="module" src="/Portfolio/assets/app.js"></script>');
      await fs.writeFile(path.join(root, "dist", "assets", "app.js"), "console.log('served');");
      await manager.start(staticServer.id);

      const origin = `http://127.0.0.1:${port}`;
      const rootResponse = await fetch(origin, { redirect: "manual" });
      expect(rootResponse.status).toBe(302);
      expect(rootResponse.headers.get("location")).toBe("/Portfolio/");
      const routeResponse = await fetch(`${origin}/Portfolio/projects/sample`);
      expect(routeResponse.status).toBe(200);
      expect(await routeResponse.text()).toContain("app.js");
      const assetResponse = await fetch(`${origin}/Portfolio/assets/app.js`);
      expect(assetResponse.status).toBe(200);
      expect(assetResponse.headers.get("content-type")).toContain("text/javascript");
      expect(await assetResponse.text()).toContain("served");
    } finally {
      await manager.stop(staticServer.id);
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

async function findFreePort(): Promise<number> {
  const listener = net.createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Could not reserve a test port.");
  await new Promise<void>((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return address.port;
}
