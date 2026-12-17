/**
 * Claude Code and Codex keep each conversation in a file; copying it to the other machine lets a
 * thread resume there with the agent's full memory. Claude finds sessions by working directory
 * (~/.claude/projects/<dir>/<id>.jsonl); Codex by id anywhere under ~/.codex/sessions.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { claudeProjectDir } from "./snapshot.js";

/** Copies sessions/claude/*.jsonl and sessions/codex/*.jsonl from a snapshot or cloud export. */
export function importSessionFiles(dir: string, projectPath: string, home = homedir()) {
  const claude = join(dir, "claude");
  if (existsSync(claude)) {
    const dest = join(home, ".claude", "projects", claudeProjectDir(projectPath));
    mkdirSync(dest, { recursive: true });
    for (const n of readdirSync(claude).filter((n) => n.endsWith(".jsonl")))
      copyFileSync(join(claude, n), join(dest, n));
  }
  const codex = join(dir, "codex");
  if (existsSync(codex)) {
    for (const n of readdirSync(codex).filter((n) => n.endsWith(".jsonl"))) {
      // Codex looks in sessions/YYYY/MM/DD/, the date in the file name (rollout-2026-12-17T…).
      const d = /rollout-(\d{4})-(\d{2})-(\d{2})/.exec(n);
      const dest = d
        ? join(home, ".codex", "sessions", d[1] as string, d[2] as string, d[3] as string)
        : join(home, ".codex", "sessions", "rig-cloud");
      mkdirSync(dest, { recursive: true });
      copyFileSync(join(codex, n), join(dest, n));
    }
  }
}
