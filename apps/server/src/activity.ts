/**
 * Activity: CPU, memory, disk and the busiest apps on this computer, with suggestions and a
 * guarded Quit. Rig only signals the user's own processes and never system ones or itself.
 */
import { execFile } from "node:child_process";
import { readFileSync, statfsSync } from "node:fs";
import { cpus, freemem, homedir, loadavg, totalmem, userInfo } from "node:os";
import { basename } from "node:path";
import { promisify } from "node:util";
import type { ActivityApp, ActivitySuggestion, SystemStats } from "@rigcode/contracts";
import { loadedModels } from "./local-models.js";

const run = promisify(execFile);
const GB = 1024 ** 3;
const MB = 1024 ** 2;

export interface Proc {
  pid: number;
  ppid: number;
  uid: number;
  cpu: number;
  rss: number;
  path: string;
}

/** Parses `ps -axo pid=,ppid=,uid=,pcpu=,rss=,comm=` (rss in KiB; the path may contain spaces). */
export function parsePs(out: string): Proc[] {
  const procs: Proc[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/);
    if (!m) continue;
    procs.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      uid: Number(m[3]),
      cpu: Number(m[4]),
      rss: Number(m[5]) * 1024,
      path: (m[6] ?? "").trim(),
    });
  }
  return procs;
}

/** Outermost `.app` bundle a path belongs to, e.g. Chrome's helpers → Google Chrome.app. */
export function appBundle(path: string): string | null {
  const i = path.indexOf(".app/");
  return i > 0 ? path.slice(0, i + 4) : null;
}

const SYSTEM_PREFIXES = [
  "/System/",
  "/usr/libexec/",
  "/usr/sbin/",
  "/sbin/",
  "/usr/bin/",
  "/bin/",
  "/Library/Apple/",
  "/Library/Application Support/Apple/",
];
const SYSTEM_NAMES = new Set([
  "launchd",
  "kernel_task",
  "WindowServer",
  "loginwindow",
  "Finder",
  "Dock",
  "SystemUIServer",
  "ControlCenter",
  "NotificationCenter",
  "Spotlight",
  "systemd",
  "init",
  "explorer.exe",
  "dwm.exe",
  "csrss.exe",
  "winlogon.exe",
  "services.exe",
  "lsass.exe",
  "svchost.exe",
]);

/** Process ids from this server up to the root: quitting any of them would quit Rig. */
function lineage(procs: Map<number, Proc>, pid = process.pid): Set<number> {
  const out = new Set<number>();
  let cur: number | undefined = pid;
  while (cur && cur > 1 && !out.has(cur)) {
    out.add(cur);
    cur = procs.get(cur)?.ppid;
  }
  return out;
}

export function isProtected(p: Proc, uid: number, rig: Set<number>): boolean {
  if (p.pid <= 1 || p.uid !== uid || rig.has(p.pid)) return true;
  if (SYSTEM_PREFIXES.some((pre) => p.path.startsWith(pre))) return true;
  if (/\/Rig\.app\//.test(p.path)) return true;
  if (/^[A-Za-z]:\\Windows\\/i.test(p.path)) return true;
  return SYSTEM_NAMES.has(basename(p.path));
}

/** Groups processes into apps (by bundle) or single processes, busiest first. */
export function groupApps(procs: Proc[], uid: number, self = process.pid): ActivityApp[] {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const rig = lineage(byPid, self);
  const groups = new Map<string, Proc[]>();
  for (const p of procs) {
    const bundle = appBundle(p.path);
    const key = bundle ? `app:${bundle}:${p.uid}` : `pid:${p.pid}`;
    const g = groups.get(key);
    if (g) g.push(p);
    else groups.set(key, [p]);
  }
  const apps: ActivityApp[] = [];
  for (const [key, members] of groups) {
    const ids = new Set(members.map((m) => m.pid));
    const roots = members.filter((m) => !ids.has(m.ppid));
    const main = roots[0] ?? members[0];
    if (!main) continue;
    const bundle = key.startsWith("app:") ? appBundle(main.path) : null;
    apps.push({
      name: bundle ? basename(bundle, ".app") : basename(main.path),
      pids: roots.map((r) => r.pid),
      processes: members.length,
      cpu: Math.round(members.reduce((n, m) => n + m.cpu, 0) * 10) / 10,
      memoryBytes: members.reduce((n, m) => n + m.rss, 0),
      protected: roots.some((r) => isProtected(r, uid, rig)),
      path: bundle ?? main.path,
    });
  }
  return apps.sort((a, b) => b.memoryBytes - a.memoryBytes);
}

let lastCpu: { idle: number; total: number } | null = null;
function cpuPercent(): number {
  let idle = 0;
  let total = 0;
  for (const c of cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  const prev = lastCpu;
  lastCpu = { idle, total };
  if (!prev || total <= prev.total) return 0;
  return Math.round((1 - (idle - prev.idle) / (total - prev.total)) * 1000) / 10;
}

async function memory(): Promise<SystemStats["memory"]> {
  const totalBytes = totalmem();
  let usedBytes = totalBytes - freemem();
  let swapUsedBytes = 0;
  let swapTotalBytes = 0;
  try {
    if (process.platform === "darwin") {
      const [{ stdout: vm }, { stdout: swap }] = await Promise.all([
        run("vm_stat", [], { timeout: 3000 }),
        run("sysctl", ["-n", "vm.swapusage"], { timeout: 3000 }),
      ]);
      const page = Number(vm.match(/page size of (\d+)/)?.[1] ?? 16384);
      const n = (label: string) =>
        Number(vm.match(new RegExp(`${label}:\\s+(\\d+)`))?.[1] ?? 0) * page;
      // Activity Monitor's "Memory Used": app memory + wired + compressed.
      const used =
        n("Anonymous pages") -
        n("Pages purgeable") +
        n("Pages wired down") +
        n("Pages occupied by compressor");
      if (used > 0) usedBytes = Math.min(used, totalBytes);
      const mb = (k: string) => Number(swap.match(new RegExp(`${k} = ([\\d.]+)M`))?.[1] ?? 0) * MB;
      swapUsedBytes = mb("used");
      swapTotalBytes = mb("total");
    } else if (process.platform === "linux") {
      const info = readFileSync("/proc/meminfo", "utf8");
      const kb = (k: string) => Number(info.match(new RegExp(`${k}:\\s+(\\d+)`))?.[1] ?? 0) * 1024;
      usedBytes = totalBytes - kb("MemAvailable");
      swapTotalBytes = kb("SwapTotal");
      swapUsedBytes = swapTotalBytes - kb("SwapFree");
    }
  } catch {}
  return { totalBytes, usedBytes, swapUsedBytes, swapTotalBytes };
}

/** Windows: CPU% from the change in each process's CPU seconds since the last sample. */
let lastWin: { at: number; cpu: Map<number, number> } | null = null;
async function windowsProcs(): Promise<Proc[]> {
  const script =
    "Get-Process | ForEach-Object { '{0}|{1}|{2}|{3}|{4}' -f $_.Id,$_.SessionId,$_.WorkingSet64,$_.CPU,$_.Path }";
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-Command", script], {
    timeout: 8000,
    maxBuffer: 8 * MB,
  });
  const now = Date.now();
  const cpuNow = new Map<number, number>();
  const procs: Proc[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const [id, session, ws, cpu, path] = line.split("|");
    const pid = Number(id);
    if (!pid) continue;
    const secs = Number(cpu) || 0;
    cpuNow.set(pid, secs);
    const prev = lastWin?.cpu.get(pid);
    const dt = lastWin ? (now - lastWin.at) / 1000 : 0;
    procs.push({
      pid,
      ppid: 0,
      // Session 0 is services; treat it like another user's.
      uid: Number(session) === 0 ? -1 : 0,
      cpu: prev !== undefined && dt > 0 ? ((secs - prev) / dt) * 100 : 0,
      rss: Number(ws) || 0,
      path: path?.trim() || `${pid}`,
    });
  }
  lastWin = { at: now, cpu: cpuNow };
  return procs;
}

async function listProcs(): Promise<{ procs: Proc[]; uid: number }> {
  if (process.platform === "win32") return { procs: await windowsProcs(), uid: 0 };
  const { stdout } = await run("ps", ["-axo", "pid=,ppid=,uid=,pcpu=,rss=,comm="], {
    timeout: 5000,
    maxBuffer: 8 * MB,
  });
  return { procs: parsePs(stdout), uid: userInfo().uid };
}

function disk(): SystemStats["disk"] {
  try {
    const s = statfsSync(homedir());
    return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
  } catch {
    return { freeBytes: 0, totalBytes: 0 };
  }
}

const fmt = (b: number) => (b >= GB ? `${(b / GB).toFixed(1)} GB` : `${Math.round(b / MB)} MB`);

/** Apps that stayed above the CPU threshold, counted across samples. */
const hot = new Map<string, number>();

export function suggest(
  stats: Omit<SystemStats, "suggestions">,
  models: { id: string; bytes: number }[],
  hotCounts = hot,
): ActivitySuggestion[] {
  const out: ActivitySuggestion[] = [];
  const { memory, disk: d } = stats;
  const pressure = memory.totalBytes ? memory.usedBytes / memory.totalBytes : 0;
  const tight = pressure >= 0.85 || memory.swapUsedBytes >= 2 * GB;
  const quittable = stats.apps.filter((a) => !a.protected && a.pids.length > 0);

  if (tight || pressure >= 0.75)
    for (const m of models)
      out.push({
        id: `unload:${m.id}`,
        level: tight ? "warning" : "info",
        title: `Unload ${m.id}`,
        detail: `This local model is holding ${fmt(m.bytes)} of memory. It reloads the next time you use it.`,
        action: { kind: "unload", label: "Unload", model: m.id },
      });

  if (tight) {
    const big = quittable.filter((a) => a.memoryBytes >= 800 * MB).slice(0, 2);
    for (const a of big)
      out.push({
        id: `mem:${a.path}`,
        level: "warning",
        title: `${a.name} is using ${fmt(a.memoryBytes)}`,
        detail:
          memory.swapUsedBytes >= 2 * GB
            ? `Memory is full and ${fmt(memory.swapUsedBytes)} has spilled to disk, which slows everything down. Quitting ${a.name} frees the most.`
            : `Memory is ${Math.round(pressure * 100)}% used. Quitting ${a.name} frees the most.`,
        action: { kind: "quit", label: "Quit", pids: a.pids, name: a.name },
      });
  }

  const seen = new Set<string>();
  for (const a of quittable) {
    seen.add(a.path);
    const count = a.cpu >= 90 ? (hotCounts.get(a.path) ?? 0) + 1 : 0;
    hotCounts.set(a.path, count);
    if (count >= 2 && !out.some((s) => s.id === `mem:${a.path}`))
      out.push({
        id: `cpu:${a.path}`,
        level: "warning",
        title: `${a.name} is busy (${Math.round(a.cpu)}% CPU)`,
        detail: `It has kept the CPU busy for a while. Quit it if it isn't doing something you expect.`,
        action: { kind: "quit", label: "Quit", pids: a.pids, name: a.name },
      });
  }
  for (const k of hotCounts.keys()) if (!seen.has(k)) hotCounts.delete(k);

  if (d.totalBytes && d.freeBytes < 10 * GB)
    out.push({
      id: "disk",
      level: d.freeBytes < 5 * GB ? "warning" : "info",
      title: `Only ${fmt(d.freeBytes)} of disk left`,
      detail:
        "Your computer slows down when the disk is nearly full. Clean up shows old build output, caches and models you can remove.",
      action: { kind: "cleanup", label: "Clean up" },
    });
  return out.slice(0, 5);
}

export async function systemStats(): Promise<SystemStats> {
  const [{ procs, uid }, mem, models] = await Promise.all([listProcs(), memory(), loadedModels()]);
  const info = cpus();
  const base = {
    at: Date.now(),
    platform: process.platform,
    cpu: {
      percent: cpuPercent(),
      cores: info.length,
      model: info[0]?.model?.trim() ?? "",
      load: loadavg().map((n) => Math.round(n * 100) / 100),
    },
    memory: mem,
    disk: disk(),
    apps: groupApps(procs, uid).slice(0, 60),
  };
  return { ...base, suggestions: suggest(base, models) };
}

/** Quits the given processes when they're still the user's own, unprotected ones. */
export async function quitProcesses(
  pids: number[],
  force: boolean,
): Promise<{ quit: string[]; skipped: string[] }> {
  const { procs, uid } = await listProcs();
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const rig = lineage(byPid);
  const quit: string[] = [];
  const skipped: string[] = [];
  const asked = new Set<string>();
  for (const pid of pids) {
    const p = byPid.get(pid);
    if (!p) continue;
    const bundle = appBundle(p.path);
    // One quit request per app, even when it has several top-level processes.
    if (bundle && !force && process.platform === "darwin") {
      if (asked.has(bundle)) continue;
      asked.add(bundle);
    }
    const name = bundle ? basename(bundle, ".app") : basename(p.path);
    if (isProtected(p, uid, rig)) {
      skipped.push(name);
      continue;
    }
    try {
      if (process.platform === "win32")
        await run("taskkill", ["/PID", String(pid), ...(force ? ["/F"] : [])], { timeout: 8000 });
      else if (process.platform === "darwin" && bundle && !force)
        // Ask the app to quit, so it can offer to save open documents.
        await run(
          "osascript",
          [
            "-e",
            "on run argv",
            "-e",
            "tell application (item 1 of argv) to quit",
            "-e",
            "end run",
            bundle,
          ],
          { timeout: 15_000 },
        );
      else process.kill(pid, force ? "SIGKILL" : "SIGTERM");
      quit.push(name);
    } catch (e) {
      if (!force) {
        // Fall back to a polite signal when AppleScript can't reach the app.
        try {
          process.kill(pid, "SIGTERM");
          quit.push(name);
          continue;
        } catch {}
      }
      skipped.push(`${name} (${(e as Error).message.split("\n")[0]})`);
    }
  }
  return { quit, skipped };
}
