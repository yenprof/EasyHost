import type { AppSettings, DeviceStats, LogEntry, ManagedServer, ProjectFolderInspection, ServerInput } from "./types";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers }
    });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("Cannot reach the local EasyHost API. Start the dashboard with `npm run dev` or `npm start`, then retry.", { cause: error });
    }
    throw error;
  }
  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const body = await response.json() as { error?: string };
      if (body.error) message = body.error;
    } catch { /* The server returned a non-JSON error response. */ }
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  servers: () => request<ManagedServer[]>("/api/servers"),
  inspectProjectFolder: (folder: string) =>
    request<ProjectFolderInspection>("/api/projects/inspect", { method: "POST", body: JSON.stringify({ folder }) }),
  selectProjectFolder: () =>
    request<{ folder: string | null }>("/api/projects/select", { method: "POST" }),
  openProjectFolder: (folder: string) =>
    request<void>("/api/projects/open", { method: "POST", body: JSON.stringify({ folder }) }),
  logs: () => request<LogEntry[]>("/api/logs"),
  settings: () => request<AppSettings>("/api/settings"),
  stats: () => request<DeviceStats>("/api/stats"),
  network: () => request<string[]>("/api/network"),
  saveServer: (input: ServerInput, id?: string) =>
    request<ManagedServer>(id ? `/api/servers/${id}` : "/api/servers", {
      method: id ? "PUT" : "POST", body: JSON.stringify(input)
    }),
  deleteServer: (id: string) => request<void>(`/api/servers/${id}`, {
    method: "DELETE", body: JSON.stringify({ confirmed: true })
  }),
  duplicateServer: (id: string) => request<ManagedServer>(`/api/servers/${id}/duplicate`, { method: "POST" }),
  serverAction: (id: string, action: "start" | "stop" | "restart", confirm: { expose?: boolean; confirmedExposure?: boolean; confirmedCustom?: boolean } = {}) =>
    request<ManagedServer>(`/api/servers/${id}/${action}`, { method: "POST", body: JSON.stringify(confirm) }),
  startAll: () => request<Array<ManagedServer | { id: string; error: string }>>("/api/servers/start-all", { method: "POST" }),
  restartAll: () => request<Array<ManagedServer | { id: string; error: string }>>("/api/servers/restart-all", { method: "POST" }),
  stopAll: () => request<{ stopped: boolean }>("/api/servers/stop-all", { method: "POST" }),
  saveSettings: (settings: AppSettings) =>
    request<AppSettings>("/api/settings", { method: "PUT", body: JSON.stringify(settings) }),
  suggestPort: (port: number, ip: string) =>
    request<{ port: number }>(`/api/ports/suggest?port=${encodeURIComponent(port)}&ip=${encodeURIComponent(ip)}`)
};

export function connectLive(onMessage: (message: { type: string; data: unknown }) => void): WebSocket {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
  socket.addEventListener("message", (event) => {
    try { onMessage(JSON.parse(event.data) as { type: string; data: unknown }); }
    catch { console.error("The live connection sent an invalid message."); }
  });
  return socket;
}
