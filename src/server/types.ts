export type ServerKind = "static" | "node" | "php" | "python" | "custom";
export type ServerStatus = "running" | "stopped" | "error";

export interface ManagedServer {
  id: string;
  name: string;
  folder: string;
  type: ServerKind;
  ip: string;
  port: number;
  env: Record<string, string>;
  autoStart: boolean;
  tags: string[];
  command?: string;
  args?: string[];
}

export interface ServerSnapshot extends ManagedServer {
  status: ServerStatus;
  pid: number | null;
  cpuPercent: number | null;
  memoryBytes: number | null;
  startedAt: number | null;
  uptimeSeconds: number;
  requestCount: number;
  error?: string;
}

export interface AppSettings {
  maxSavedServers: number;
  maxRunningServers: number;
  alerts: {
    cpuPercent: number;
    memoryPercent: number;
    diskPercent: number;
  };
  theme: "light" | "dark" | "system";
}

export interface SavedState {
  servers: ManagedServer[];
  settings: AppSettings;
}

export interface LogEntry {
  serverId: string;
  serverName: string;
  timestamp: number;
  stream: "stdout" | "stderr" | "system";
  message: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  maxSavedServers: 50,
  maxRunningServers: 10,
  alerts: { cpuPercent: 85, memoryPercent: 85, diskPercent: 90 },
  theme: "system"
};
