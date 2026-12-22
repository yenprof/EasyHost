import { describe, expect, it } from "vitest";
import { isAllowedOrigin, isLocalHostHeader, resolveInsideFolder } from "./security.js";

describe("local dashboard request boundary", () => {
  it("accepts loopback Host headers and rejects DNS-rebinding hostnames", () => {
    expect(isLocalHostHeader("127.0.0.1:3210")).toBe(true);
    expect(isLocalHostHeader("localhost:5173")).toBe(true);
    expect(isLocalHostHeader("attacker.example")).toBe(false);
    expect(isLocalHostHeader(undefined)).toBe(false);
  });

  it("only accepts loopback origins", () => {
    expect(isAllowedOrigin("http://127.0.0.1:5173")).toBe(true);
    expect(isAllowedOrigin("http://localhost:3210")).toBe(true);
    expect(isAllowedOrigin("https://attacker.example")).toBe(false);
    expect(isAllowedOrigin("not a url")).toBe(false);
  });
});

describe("static server file boundary", () => {
  it("keeps normal requests inside the configured folder", () => {
    const root = process.platform === "win32" ? "C:\\projects\\site" : "/projects/site";
    expect(resolveInsideFolder(root, "/assets/app.css")).toBe(
      process.platform === "win32" ? "C:\\projects\\site\\assets\\app.css" : "/projects/site/assets/app.css"
    );
  });

  it("blocks encoded parent traversal", () => {
    const root = process.platform === "win32" ? "C:\\projects\\site" : "/projects/site";
    expect(() => resolveInsideFolder(root, "/%2e%2e/secrets.txt")).toThrow("outside this server's folder");
    expect(() => resolveInsideFolder(root, "/%2e%2e%2f..%2fsecrets.txt")).toThrow("outside this server's folder");
  });
});
