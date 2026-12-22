export type Page = "dashboard" | "servers" | "logs" | "settings";
export type ServerKind = "static" | "node" | "php" | "python" | "custom";
export type ServerStatus = "running" | "stopped" | "error";
export interface ServerInput {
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
export interface ProjectFolderInspection {
  entrypoint: "built" | "source" | "missing";
  framework?: string;
  projectName?: string;
  summary: string;
  basePath?: string;
  recommendation?: {
    folder: string;
    title: string;
    detail: string;
  };
}
export interface ManagedServer extends ServerInput {
  id: string;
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
  alerts: { cpuPercent: number; memoryPercent: number; diskPercent: number };
  theme: "light" | "dark" | "system";
}
export interface LogEntry {
  serverId: string;
  serverName: string;
  timestamp: number;
  stream: "stdout" | "stderr" | "system";
  message: string;
}
export interface DeviceStats {
  timestamp: number;
  cpu: { overall: number; cores: number[] };
  memory: { usedBytes: number; totalBytes: number; percent: number };
  disks: Array<{ mount: string; usedBytes: number; totalBytes: number; percent: number }>;
  network: Array<{ name: string; rxBytesPerSecond: number; txBytesPerSecond: number }>;
  gpu: Array<{
    name: string;
    vendor: string;
    utilizationPercent: number | null;
    memoryUsedBytes: number | null;
    memoryTotalBytes: number | null;
    temperatureCelsius: number | null;
  }>;
  os: { platform: string; distro: string; release: string; hostname: string; uptimeSeconds: number };
}
export interface LiveMessage {
  type: "servers" | "stats" | "log";
  data: ManagedServer[] | DeviceStats | LogEntry;
}
