import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { killOrphanedAgents, writeAgentsFile } from "../src/lifecycle.js";

const dirs: string[] = [];
const kids: { pid: number; kill: () => void }[] = [];

afterEach(async () => {
  for (const k of kids.splice(0)) {
    try {
      k.kill();
    } catch {}
  }
  for (const d of dirs.splice(0)) {
    process.env.RIG_DATA_DIR = d;
    writeAgentsFile([]);
  }
  delete process.env.RIG_DATA_DIR;
});

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const waitGone = async (pid: number, ms = 3000) => {
  for (let t = 0; t < ms && isAlive(pid); t += 40) await new Promise((r) => setTimeout(r, 40));
  return !isAlive(pid);
};

function sleepChild(marker: string) {
  const child = spawn(
    process.execPath,
    ["-e", `void ${JSON.stringify(marker)}; setInterval(() => {}, 1000)`],
    {
      detached: process.platform !== "win32",
      stdio: "ignore",
    },
  );
  if (!child.pid) throw new Error("no pid");
  child.unref();
  kids.push({
    pid: child.pid,
    kill: () => {
      try {
        if (process.platform === "win32") child.kill("SIGKILL");
        else process.kill(-child.pid!, "SIGKILL");
      } catch {}
    },
  });
  return child.pid;
}

describe("killOrphanedAgents", () => {
  it("kills a recorded agent whose command still matches", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-life-"));
    dirs.push(dir);
    process.env.RIG_DATA_DIR = dir;
    const marker = `rig-orphan-${Date.now()}`;
    const pid = sleepChild(marker);
    writeAgentsFile([{ pid, command: marker }]);
    const logs: string[] = [];
    await killOrphanedAgents((s) => logs.push(s));
    expect(logs.some((l) => l.includes(String(pid)))).toBe(true);
    expect(await waitGone(pid)).toBe(true);
  });

  it("skips a live pid whose command no longer matches (pid reuse)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-life-"));
    dirs.push(dir);
    process.env.RIG_DATA_DIR = dir;
    const marker = `rig-keep-${Date.now()}`;
    const pid = sleepChild(marker);
    writeAgentsFile([{ pid, command: "definitely-not-this-process-xyz" }]);
    const logs: string[] = [];
    await killOrphanedAgents((s) => logs.push(s));
    expect(logs).toEqual([]);
    expect(isAlive(pid)).toBe(true);
  });
});
