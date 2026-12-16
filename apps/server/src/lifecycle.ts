import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { APP_ID, dataDir } from "./config.js";

export type ServerFile = { app: string; pid: number; port: number; startedAt: number };

export const serverFilePath = () => join(dataDir(), "server.json");

function readServerFile(): ServerFile | null {
  try {
    return JSON.parse(readFileSync(serverFilePath(), "utf8")) as ServerFile;
  } catch {
    return null;
  }
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** If a previous Rig server is still running (e.g. from another terminal), stop it. */
export async function stopPreviousServer(log: (s: string) => void) {
  const prev = readServerFile();
  if (!prev || prev.pid === process.pid || !isAlive(prev.pid)) return;
  // Only kill it if it really is Rig answering on that port (pids can be reused).
  try {
    const res = await fetch(`http://127.0.0.1:${prev.port}/__rig/health`, {
      signal: AbortSignal.timeout(1500),
    });
    const body = (await res.json()) as { app?: string; pid?: number };
    if (body.app !== APP_ID || body.pid !== prev.pid) return;
  } catch {
    return;
  }
  log(`Stopping previous Rig server (pid ${prev.pid}) on port ${prev.port}…`);
  process.kill(prev.pid, "SIGTERM");
  for (let i = 0; i < 50 && isAlive(prev.pid); i++) await sleep(100);
  if (isAlive(prev.pid)) process.kill(prev.pid, "SIGKILL");
  await sleep(100);
}

export function isPortFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer()
      .once("error", () => resolve(false))
      .once("listening", () => srv.close(() => resolve(true)))
      .listen(port, host);
  });
}

export async function findFreePort(start: number, attempts = 20): Promise<number> {
  for (let p = start; p < start + attempts; p++) if (await isPortFree(p)) return p;
  throw new Error(
    `No free port found between ${start} and ${start + attempts - 1}. Set RIG_PORT to another port.`,
  );
}

export function writeServerFile(port: number) {
  const f: ServerFile = { app: APP_ID, pid: process.pid, port, startedAt: Date.now() };
  writeFileSync(serverFilePath(), JSON.stringify(f, null, 2));
}

export function removeServerFile() {
  const f = readServerFile();
  if (f?.pid === process.pid && existsSync(serverFilePath())) rmSync(serverFilePath());
}

// ---------- Agent processes left behind by a crashed server ----------

type AgentRecord = { pid: number; command: string };
const agentsFilePath = () => join(dataDir(), "agents.json");

export function writeAgentsFile(procs: AgentRecord[]) {
  try {
    if (procs.length) writeFileSync(agentsFilePath(), JSON.stringify(procs));
    else if (existsSync(agentsFilePath())) rmSync(agentsFilePath());
  } catch {
    // Best effort; never break a turn over bookkeeping.
  }
}

/** Kills agent process groups recorded by a previous server that didn't shut down cleanly. */
export async function killOrphanedAgents(log: (s: string) => void) {
  let procs: AgentRecord[] = [];
  try {
    procs = JSON.parse(readFileSync(agentsFilePath(), "utf8"));
  } catch {
    return;
  }
  for (const { pid, command } of procs) {
    if (!isAlive(pid)) continue;
    // PIDs get reused: only kill it if it is still the agent we started.
    let current = "";
    try {
      current = execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" });
    } catch {
      continue;
    }
    if (!current.includes(command)) continue;
    log(`Stopping agent process left over from a previous run (pid ${pid})`);
    const kill = (sig: NodeJS.Signals) => {
      try {
        process.kill(-pid, sig);
      } catch {
        try {
          process.kill(pid, sig);
        } catch {}
      }
    };
    kill("SIGTERM");
    for (let i = 0; i < 16 && isAlive(pid); i++) await sleep(50);
    if (isAlive(pid)) kill("SIGKILL");
  }
  writeAgentsFile([]);
}
