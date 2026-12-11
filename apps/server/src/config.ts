import { homedir } from "node:os";
import { join } from "node:path";

export const VERSION = "0.1.0";
export const APP_ID = "loomcode";

/** Where Loom keeps its database and runtime files. Override with LOOM_DATA_DIR. */
export function dataDir(): string {
  return process.env.LOOM_DATA_DIR ?? join(homedir(), ".loomcode");
}

export const DEFAULT_PORT = Number(process.env.LOOM_PORT ?? 4580);
