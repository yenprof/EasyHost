import path from "node:path";
import type { Request, Response, NextFunction } from "express";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function isLocalHostHeader(value: string | undefined): boolean {
  if (!value) return false;
  const host = value.startsWith("[")
    ? value.slice(0, value.indexOf("]") + 1)
    : value.split(":")[0];
  return typeof host === "string" && LOCAL_HOSTS.has(host.toLowerCase());
}

export function isAllowedOrigin(value: string | undefined): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      isLocalHostHeader(url.host);
  } catch {
    return false;
  }
}

export function localRequestGuard(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!isLocalHostHeader(req.headers.host)) {
    res.status(403).json({ error: "This dashboard only accepts local requests." });
    return;
  }
  if (!isAllowedOrigin(req.headers.origin)) {
    res.status(403).json({ error: "Request origin must be localhost or 127.0.0.1." });
    return;
  }
  next();
}

export function resolveInsideFolder(folder: string, requestPath: string): string {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(requestPath);
  } catch {
    throw new Error("The requested file path contains invalid URL encoding.");
  }

  const root = path.resolve(folder);
  const candidate = path.resolve(root, `.${path.sep}${decodedPath.replace(/^[/\\]+/, "")}`);
  assertInsideFolder(root, candidate);
  return candidate;
}

export function assertInsideFolder(folder: string, candidate: string): void {
  const relative = path.relative(path.resolve(folder), path.resolve(candidate));
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("The requested file is outside this server's folder.");
  }
}
