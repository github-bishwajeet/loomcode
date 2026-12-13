import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Load KEY=VALUE lines into process.env without overriding existing values. */
function applyEnvFile(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i <= 0) continue;
    const key = t.slice(0, i).trim();
    let val = t.slice(i + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    )
      val = val.slice(1, -1);
    if (key && process.env[key] === undefined) process.env[key] = val;
  }
}

/**
 * Clerk keys: repo `.env`, then `~/.rigcode/clerk.env` (for packaged desktop).
 * Call once at process start.
 */
export function loadRigEnv() {
  const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
  applyEnvFile(join(repoRoot, ".env"));
  applyEnvFile(join(repoRoot, "apps/server/.env"));
  applyEnvFile(join(homedir(), ".rigcode", "clerk.env"));
}
