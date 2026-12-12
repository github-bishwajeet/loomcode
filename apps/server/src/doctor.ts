import { accessSync, constants, mkdirSync } from "node:fs";
import { dataDir } from "./config.js";
import { detectClaude } from "./providers/claude.js";

export type Check = { name: string; status: "ok" | "warn" | "fail"; detail: string; fix?: string };

export async function runChecks(): Promise<Check[]> {
  const checks: Check[] = [];

  const major = Number(process.versions.node.split(".")[0]);
  checks.push(
    major >= 24
      ? { name: "Node.js", status: "ok", detail: process.versions.node }
      : major >= 22
        ? {
            name: "Node.js",
            status: "warn",
            detail: `${process.versions.node} works; 24 recommended`,
            fix: "nvm use",
          }
        : {
            name: "Node.js",
            status: "fail",
            detail: `${process.versions.node} is too old`,
            fix: "nvm use (Node 24)",
          },
  );

  const dir = dataDir();
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    checks.push({ name: "Data folder", status: "ok", detail: dir });
  } catch (e) {
    checks.push({
      name: "Data folder",
      status: "fail",
      detail: `${dir} is not writable (${e})`,
      fix: "Set LOOM_DATA_DIR to a writable folder",
    });
  }

  try {
    const { DatabaseSync } = await import("node:sqlite");
    new DatabaseSync(":memory:").close();
    checks.push({ name: "SQLite", status: "ok", detail: "built-in node:sqlite" });
  } catch (e) {
    checks.push({
      name: "SQLite",
      status: "fail",
      detail: `node:sqlite unavailable: ${(e as Error).message.split("\n")[0]}`,
      fix: "Use Node 22.13 or newer (run `nvm use`)",
    });
  }

  const claude = await detectClaude();
  checks.push({
    name: "Claude auth",
    status: claude.signedIn === false ? "fail" : claude.signedIn ? "ok" : "warn",
    detail: claude.detail ?? "unknown",
    fix: claude.fix ?? undefined,
  });

  return checks;
}

/** Sends a tiny real prompt to prove the agent works end-to-end. Costs a few tokens. */
export async function liveCheck(): Promise<Check> {
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  try {
    for await (const m of query({
      prompt: "Reply with exactly: OK",
      options: { maxTurns: 1, cwd: dataDir() },
    })) {
      if (m.type === "result")
        return m.subtype === "success" && !m.is_error
          ? { name: "Claude live test", status: "ok", detail: `replied "${m.result.trim()}"` }
          : { name: "Claude live test", status: "fail", detail: m.subtype };
    }
    return { name: "Claude live test", status: "fail", detail: "no result" };
  } catch (e) {
    return {
      name: "Claude live test",
      status: "fail",
      detail: (e as Error).message,
      fix: "Run `claude auth login`",
    };
  }
}

export function formatChecks(checks: Check[]): string {
  const icon = { ok: "✔", warn: "!", fail: "✖" };
  return checks
    .map(
      (c) =>
        `  ${icon[c.status]} ${c.name.padEnd(17)} ${c.detail}${c.fix && c.status !== "ok" ? `\n      → ${c.fix}` : ""}`,
    )
    .join("\n");
}
