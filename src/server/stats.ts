import os from "node:os";
import si from "systeminformation";

const GPU_REFRESH_INTERVAL_MS = 15_000;
const BYTES_PER_MEGABYTE = 1024 * 1024;
type GraphicsController = Awaited<ReturnType<typeof si.graphics>>["controllers"][number];

export interface GpuControllerStats {
  name: string;
  vendor: string;
  utilizationPercent: number | null;
  memoryUsedBytes: number | null;
  memoryTotalBytes: number | null;
  temperatureCelsius: number | null;
}

export interface DeviceStats {
  timestamp: number;
  cpu: { overall: number; cores: number[] };
  memory: { usedBytes: number; totalBytes: number; percent: number };
  disks: Array<{ mount: string; usedBytes: number; totalBytes: number; percent: number }>;
  network: Array<{ name: string; rxBytesPerSecond: number; txBytesPerSecond: number }>;
  gpu: GpuControllerStats[];
  os: { platform: string; distro: string; release: string; hostname: string; uptimeSeconds: number };
}

let gpuCache: GpuControllerStats[] = [];
let gpuCacheExpiresAt = 0;
let gpuRefresh: Promise<GpuControllerStats[]> | null = null;

export async function collectProcessMetrics(pids: number[]): Promise<Map<number, { cpuPercent: number; memoryBytes: number }>> {
  if (!pids.length) return new Map();
  const wanted = new Set(pids);
  const processes = await si.processes();
  return new Map(processes.list
    .filter((process) => wanted.has(process.pid))
    .map((process) => [process.pid, {
      cpuPercent: Number.isFinite(process.cpu) ? Math.round(process.cpu * 10) / 10 : 0,
      memoryBytes: Number.isFinite(process.memRss) ? process.memRss * 1024 : 0
    }]));
}

export async function collectDeviceStats(): Promise<DeviceStats> {
  const [load, memory, disks, network, gpu] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    si.fsSize(),
    si.networkStats(),
    getGpuStats()
  ]);
  return {
    timestamp: Date.now(),
    cpu: {
      overall: round(load.currentLoad),
      cores: load.cpus.map((core) => round(core.load))
    },
    memory: {
      usedBytes: memory.used,
      totalBytes: memory.total,
      percent: memory.total ? round((memory.used / memory.total) * 100) : 0
    },
    disks: disks.map((disk) => ({
      mount: disk.mount,
      usedBytes: disk.used,
      totalBytes: disk.size,
      percent: disk.size ? round((disk.used / disk.size) * 100) : 0
    })),
    network: network.map((item) => ({
      name: item.iface,
      rxBytesPerSecond: item.rx_sec,
      txBytesPerSecond: item.tx_sec
    })),
    gpu,
    os: {
      platform: os.platform(),
      distro: `${os.type()} ${os.release()}`,
      release: os.release(),
      hostname: os.hostname(),
      uptimeSeconds: os.uptime()
    }
  };
}

export function mapGpuControllers(controllers: GraphicsController[]): GpuControllerStats[] {
  return controllers.map((controller) => {
    const utilization = finiteNumber(controller.utilizationGpu);
    const temperature = finiteNumber(controller.temperatureGpu);
    return {
      name: controller.model.trim() || controller.name?.trim() || controller.vendor || "Graphics processor",
      vendor: controller.vendor || "Unknown vendor",
      utilizationPercent: utilization === null ? null : Math.min(100, Math.max(0, round(utilization))),
      memoryUsedBytes: megabytesToBytes(controller.memoryUsed),
      memoryTotalBytes: megabytesToBytes(controller.memoryTotal),
      temperatureCelsius: temperature === null ? null : round(temperature)
    };
  });
}

async function getGpuStats(): Promise<GpuControllerStats[]> {
  if (Date.now() < gpuCacheExpiresAt) return gpuCache;
  if (!gpuRefresh) {
    gpuRefresh = si.graphics()
      .then(({ controllers }) => mapGpuControllers(controllers))
      .catch((error: unknown) => {
        console.warn(`GPU telemetry is unavailable: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      })
      .then((controllers) => {
        gpuCache = controllers;
        gpuCacheExpiresAt = Date.now() + GPU_REFRESH_INTERVAL_MS;
        return controllers;
      })
      .finally(() => { gpuRefresh = null; });
  }
  return gpuRefresh;
}

function megabytesToBytes(value: number | undefined): number | null {
  const megabytes = finiteNumber(value);
  return megabytes === null || megabytes < 0 ? null : megabytes * BYTES_PER_MEGABYTE;
}

function finiteNumber(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function round(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : 0;
}
