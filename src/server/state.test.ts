import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("saved settings location", () => {
  const originalDataDirectory = process.env.EASYHOST_DATA_DIR;

  afterEach(() => {
    if (originalDataDirectory === undefined) delete process.env.EASYHOST_DATA_DIR;
    else process.env.EASYHOST_DATA_DIR = originalDataDirectory;
    vi.resetModules();
  });

  it("uses the per-user data directory configured by the desktop wrapper", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "easyhost-app-data-"));
    const dataDirectory = path.join(root, "profile");
    try {
      process.env.EASYHOST_DATA_DIR = dataDirectory;
      vi.resetModules();
      const { loadState } = await import("./state.js");

      const state = await loadState();

      expect(state.servers).toEqual([]);
      await expect(fs.access(path.join(dataDirectory, "settings.json"))).resolves.toBeUndefined();
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
