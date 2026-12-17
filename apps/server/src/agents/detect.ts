import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { spawnTarget } from "./win-spawn.js";

/**
 * Places agent CLIs are commonly installed but that may be missing from PATH
 * (e.g. when the desktop app is launched from the Dock with a minimal environment).
 */
export function knownBinDirs(): string[] {
  const home = homedir();
  const dirs = [
    join(home, ".local/bin"),
    join(home, ".bun/bin"),
    join(home, ".npm-global/bin"),
    join(home, ".volta/bin"),
    join(home, ".opencode/bin"),
    join(home, ".cursor/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  // Kiro CLI's macOS installer also ships binaries inside the app bundle.
  if (process.platform === "darwin") {
    dirs.push(
      "/Applications/Kiro CLI.app/Contents/MacOS",
      join(home, "Applications", "Kiro CLI.app", "Contents", "MacOS"),
    );
  }
  return dirs;
}

const isExecutable = (file: string) => {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** Finds the first executable named one of `names` on PATH or in known install folders. */
export function findBinary(
  names: string[],
  envPath = process.env.PATH ?? "",
  extraDirs = knownBinDirs(),
): string | null {
  const dirs = [...envPath.split(delimiter).filter(Boolean), ...extraDirs];
  // npm also writes an extensionless sh script next to each .cmd shim; Windows can't run it.
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of dirs)
    for (const name of names)
      for (const ext of exts) {
        const file = join(dir, name + ext);
        if (isExecutable(file)) return file;
      }
  return null;
}

export type RunResult = { ok: boolean; stdout: string; stderr: string; timedOut: boolean };

/** Runs a short command (version / auth status). Never throws. */
export function runQuick(cmd: string, args: string[], timeoutMs = 10_000): Promise<RunResult> {
  return new Promise((resolve) => {
    const target = spawnTarget(cmd, args);
    execFile(
      target.command,
      target.args,
      {
        windowsVerbatimArguments: target.windowsVerbatimArguments,
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, NO_COLOR: "1" },
      },
      (err, stdout, stderr) =>
        resolve({
          ok: !err,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
          timedOut: Boolean(err && (err as { killed?: boolean }).killed),
        }),
    );
  });
}

/** Pulls the first x.y.z out of version output like "codex-cli 0.177.3". */
export function parseVersion(text: string): string | null {
  return text.match(/(\d+)\.(\d+)\.(\d+)/)?.[0] ?? null;
}

/** -1, 0 or 1. Missing parts count as 0; non-numeric versions compare equal. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (Number.isNaN(x) || Number.isNaN(y)) return 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
