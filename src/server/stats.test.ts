import { describe, expect, it } from "vitest";
import { mapGpuControllers } from "./stats.js";

describe("GPU telemetry", () => {
  it("normalizes available utilization, memory, and temperature readings", () => {
    const controllers = [{
      vendor: "NVIDIA",
      model: "Example Graphics",
      bus: "PCI",
      vram: 8192,
      vramDynamic: false,
      utilizationGpu: 42.6,
      memoryUsed: 1024,
      memoryTotal: 8192,
      temperatureGpu: 51.27
    }];

    expect(mapGpuControllers(controllers)).toEqual([{
      name: "Example Graphics",
      vendor: "NVIDIA",
      utilizationPercent: 42.6,
      memoryUsedBytes: 1024 * 1024 * 1024,
      memoryTotalBytes: 8192 * 1024 * 1024,
      temperatureCelsius: 51.3
    }]);
  });

  it("marks telemetry unavailable instead of inventing readings", () => {
    const controllers = [{
      vendor: "Example vendor",
      model: "Integrated Graphics",
      bus: "PCI",
      vram: null,
      vramDynamic: true
    }];

    expect(mapGpuControllers(controllers)).toEqual([{
      name: "Integrated Graphics",
      vendor: "Example vendor",
      utilizationPercent: null,
      memoryUsedBytes: null,
      memoryTotalBytes: null,
      temperatureCelsius: null
    }]);
  });

  it("rejects invalid readings and clamps utilization to a valid percentage", () => {
    const controllers = [{
      vendor: "Example vendor",
      model: "",
      bus: "PCI",
      vram: null,
      vramDynamic: false,
      name: "Fallback GPU",
      utilizationGpu: 150,
      memoryUsed: Number.NaN,
      memoryTotal: -1,
      temperatureGpu: Number.POSITIVE_INFINITY
    }];

    expect(mapGpuControllers(controllers)).toEqual([{
      name: "Fallback GPU",
      vendor: "Example vendor",
      utilizationPercent: 100,
      memoryUsedBytes: null,
      memoryTotalBytes: null,
      temperatureCelsius: null
    }]);
  });
});
