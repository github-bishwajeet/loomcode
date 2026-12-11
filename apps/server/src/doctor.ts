import { execFile } from "node:child_process";
import { accessSync, constants, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dataDir } from "./config.js";

export type Check = { name: string; status: "ok" | "warn" | "fail"; detail: string; fix?: string };

function run(cmd: string, args: string[], timeoutMs: number) {
  return new Promise<{ code: number | null; stdout: string }>((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout) =>
      resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stdout: String(stdout) }),
    );
  });
}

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
    const Database = createRequire(import.meta.url)("better-sqlite3");
    new Database(":memory:").close();
    checks.push({ name: "SQLite", status: "ok", detail: "better-sqlite3 loaded" });
  } catch (e) {
    checks.push({
      name: "SQLite",
      status: "fail",
      detail: `better-sqlite3 failed to load: ${(e as Error).message.split("\n")[0]}`,
      fix: "Run `nvm use` then `bun install` again (the native module must match your Node version)",
    });
  }

  if (process.env.ANTHROPIC_API_KEY) {
    checks.push({ name: "Claude auth", status: "ok", detail: "ANTHROPIC_API_KEY is set" });
  } else {
    const r = await run("claude", ["auth", "status"], 15_000);
    if (r.code === 0) {
      try {
        const s = JSON.parse(r.stdout) as {
          loggedIn?: boolean;
          authMethod?: string;
          apiProvider?: string;
        };
        checks.push(
          s.loggedIn
            ? {
                name: "Claude auth",
                status: "ok",
                detail: `logged in (${s.apiProvider ?? s.authMethod ?? "claude"})`,
              }
            : {
                name: "Claude auth",
                status: "fail",
                detail: "not logged in",
                fix: "Run `claude auth login`",
              },
        );
      } catch {
        checks.push({
          name: "Claude auth",
          status: "warn",
          detail: "could not read `claude auth status` output",
        });
      }
    } else {
      checks.push({
        name: "Claude auth",
        status: "warn",
        detail: "`claude` CLI not found, so login can't be verified",
        fix: "Install Claude Code and run `claude auth login`, or set ANTHROPIC_API_KEY",
      });
    }
  }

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
