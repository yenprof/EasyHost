import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";

describe("local API errors", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("explains how to restore the API when a request cannot connect", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    await expect(api.servers()).rejects.toThrow(
      "Cannot reach the local EasyHost API. Start the dashboard with `npm run dev` or `npm start`, then retry."
    );
  });
});
