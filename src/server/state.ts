import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_SETTINGS, type AppSettings, type SavedState } from "./types.js";

const configuredDataDirectory = process.env.EASYHOST_DATA_DIR?.trim();
const dataDirectory = configuredDataDirectory
  ? path.resolve(configuredDataDirectory)
  : path.resolve(process.cwd(), "data");
const stateFile = path.join(dataDirectory, "settings.json");

export async function loadState(): Promise<SavedState> {
  await fs.mkdir(dataDirectory, { recursive: true });
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(stateFile, "utf8"));
    if (!isSavedState(parsed)) {
      throw new Error(`Saved settings in ${stateFile} are invalid. Fix or remove that file, then restart.`);
    }
    return {
      servers: parsed.servers,
      settings: { ...DEFAULT_SETTINGS, ...parsed.settings, alerts: { ...DEFAULT_SETTINGS.alerts, ...parsed.settings.alerts } }
    };
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      const initialState = { servers: [], settings: DEFAULT_SETTINGS };
      await saveState(initialState);
      return initialState;
    }
    if (error instanceof SyntaxError) {
      throw new Error(`Saved settings in ${stateFile} are not valid JSON. Repair the file or move it aside, then restart. ${error.message}`);
    }
    throw error;
  }
}

export async function saveState(state: SavedState): Promise<void> {
  await fs.mkdir(dataDirectory, { recursive: true });
  const temporaryFile = `${stateFile}.tmp`;
  await fs.writeFile(temporaryFile, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await fs.rename(temporaryFile, stateFile);
}

export function validateSettings(value: unknown): AppSettings {
  if (!value || typeof value !== "object") throw new Error("Settings must be an object.");
  const input = value as Partial<AppSettings>;
  const integer = (name: string, candidate: number | undefined, min: number, max: number): number => {
    if (!Number.isInteger(candidate) || candidate! < min || candidate! > max) {
      throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
    }
    return candidate!;
  };
  const alerts = input.alerts;
  if (!alerts) throw new Error("Alert thresholds are required.");
  const theme = input.theme;
  if (theme !== "light" && theme !== "dark" && theme !== "system") throw new Error("Theme must be light, dark, or system.");
  return {
    maxSavedServers: integer("Saved server limit", input.maxSavedServers, 1, 500),
    maxRunningServers: integer("Running server limit", input.maxRunningServers, 1, 100),
    alerts: {
      cpuPercent: integer("CPU alert", alerts.cpuPercent, 1, 100),
      memoryPercent: integer("Memory alert", alerts.memoryPercent, 1, 100),
      diskPercent: integer("Disk alert", alerts.diskPercent, 1, 100)
    },
    theme
  };
}

function isSavedState(value: unknown): value is SavedState {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<SavedState>;
  return Array.isArray(state.servers) &&
    state.servers.every((server) => server && typeof server.id === "string" && typeof server.folder === "string") &&
    !!state.settings && typeof state.settings === "object";
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
