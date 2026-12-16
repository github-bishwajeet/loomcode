/**
 * Wave 3 always-on host daemon — user LaunchAgent on macOS.
 *
 * Safety model:
 * - `host.daemon` only probes status (never installs/loads).
 * - `host.daemon.generate` returns a text preview only.
 * - `host.daemon.install` writes + optional `launchctl load` only when `confirm: true`.
 * - Never installs system-wide launchd/systemd without explicit user confirmation.
 * - Linux/Windows soft-fail with honest TODO detail.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type {
  HostDaemonGenerateResult,
  HostDaemonInstallResult,
  HostDaemonResult,
  HostDaemonStatus,
  HostDaemonUnitKind,
} from "@rigcode/contracts";
import { dataDir, DEFAULT_PORT } from "./config.js";
import { runQuick, type RunResult } from "./agents/detect.js";

/** launchd label / LaunchAgents basename (without .plist). */
export const DAEMON_LABEL = "com.rigcode.host";
export const DAEMON_PLIST_NAME = `${DAEMON_LABEL}.plist`;
/** Suggested systemd user unit name (preview only — install not implemented). */
export const DAEMON_SYSTEMD_UNIT = "rigcode-host.service";

export type HostDaemonFs = {
  exists: (path: string) => boolean;
  mkdir: (path: string, opts?: { recursive?: boolean }) => void;
  writeFile: (path: string, data: string) => void;
  homedir: () => string;
};

export type HostDaemonExec = (
  cmd: string,
  args: string[],
  timeoutMs?: number,
) => Promise<RunResult>;

export type HostDaemonPlatform = "darwin" | "linux" | "win32" | "other";

export type HostDaemonOptions = {
  refresh?: boolean;
  platform?: HostDaemonPlatform;
  fs?: HostDaemonFs;
  exec?: HostDaemonExec;
  /** Override uid used for `launchctl print gui/<uid>/…`. */
  uid?: number;
  /** Override ProgramArguments for generate/install (tests). */
  programArguments?: string[];
  workingDirectory?: string;
  env?: Record<string, string>;
  now?: () => number;
};

const defaultFs: HostDaemonFs = {
  exists: (p) => existsSync(p),
  mkdir: (p, opts) => mkdirSync(p, opts),
  writeFile: (p, data) => writeFileSync(p, data, "utf8"),
  homedir,
};

function platformOf(p?: HostDaemonPlatform): HostDaemonPlatform {
  if (p) return p;
  if (process.platform === "darwin") return "darwin";
  if (process.platform === "linux") return "linux";
  if (process.platform === "win32") return "win32";
  return "other";
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function plistPath(fs: HostDaemonFs): string {
  return join(fs.homedir(), "Library", "LaunchAgents", DAEMON_PLIST_NAME);
}

function logPaths(fs: HostDaemonFs): { stdout: string; stderr: string } {
  const logs = join(dataDir(), "logs");
  return {
    stdout: join(logs, "host.stdout.log"),
    stderr: join(logs, "host.stderr.log"),
  };
}

/** Resolve how the LaunchAgent should start Rig (current process by default). */
export function resolveDaemonProgram(
  opts: Pick<HostDaemonOptions, "programArguments" | "workingDirectory" | "env"> = {},
): { args: string[]; cwd: string; env: Record<string, string> } {
  if (opts.programArguments?.length) {
    return {
      args: opts.programArguments,
      cwd: opts.workingDirectory ?? process.cwd(),
      env: {
        RIG_SERVE_WEB: "1",
        RIG_PORT: String(DEFAULT_PORT),
        ...opts.env,
      },
    };
  }
  const entry = process.argv[1];
  const args =
    entry && !entry.includes("node_modules/vitest")
      ? [process.execPath, ...process.argv.slice(1)]
      : [process.execPath, "-e", "console.error('Set ProgramArguments to your Rig server entry')"];
  const env: Record<string, string> = {
    RIG_SERVE_WEB: process.env.RIG_SERVE_WEB ?? "1",
    RIG_PORT: process.env.RIG_PORT ?? String(DEFAULT_PORT),
  };
  if (process.env.RIG_DATA_DIR) env.RIG_DATA_DIR = process.env.RIG_DATA_DIR;
  if (process.env.RIG_WEB_DIR) env.RIG_WEB_DIR = process.env.RIG_WEB_DIR;
  if (process.env.PATH) env.PATH = process.env.PATH;
  if (opts.env) Object.assign(env, opts.env);
  return {
    args,
    cwd: opts.workingDirectory ?? process.cwd(),
    env,
  };
}

function renderLaunchAgentPlist(
  opts: Pick<HostDaemonOptions, "programArguments" | "workingDirectory" | "env" | "fs"> = {},
): string {
  const fs = opts.fs ?? defaultFs;
  const { args, cwd, env } = resolveDaemonProgram(opts);
  const logs = logPaths(fs);
  const argXml = args.map((a) => `    <string>${escapeXml(a)}</string>`).join("\n");
  const envXml = Object.entries(env)
    .map(([k, v]) => `    <key>${escapeXml(k)}</key>\n    <string>${escapeXml(v)}</string>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${DAEMON_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${argXml}
  </array>
  <key>WorkingDirectory</key>
  <string>${escapeXml(cwd)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>EnvironmentVariables</key>
  <dict>
${envXml}
  </dict>
  <key>StandardOutPath</key>
  <string>${escapeXml(logs.stdout)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(logs.stderr)}</string>
</dict>
</plist>
`;
}

function renderSystemdUnit(
  opts: Pick<HostDaemonOptions, "programArguments" | "workingDirectory" | "env"> = {},
): string {
  const { args, cwd, env } = resolveDaemonProgram(opts);
  const exec = args.map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(" ");
  const envLines = Object.entries(env)
    .map(([k, v]) => `Environment=${k}=${v}`)
    .join("\n");
  return `[Unit]
Description=Rig always-on host
After=network.target

[Service]
Type=simple
WorkingDirectory=${cwd}
ExecStart=${exec}
Restart=on-failure
RestartSec=3
${envLines}

[Install]
WantedBy=default.target
`;
}

function generateInstructions(plist: string): string {
  return [
    `Install (explicit only): host.daemon.install with confirm:true, or manually:`,
    `  mkdir -p ~/Library/LaunchAgents`,
    `  # write plist to ${plist}`,
    `  launchctl load -w ${plist}`,
    `Preview: host.daemon.generate. Unload: launchctl unload ${plist}.`,
  ].join("\n");
}

async function launchctlLoaded(
  exec: HostDaemonExec,
  uid: number,
): Promise<{ loaded: boolean; running: boolean; detail: string | null }> {
  // Prefer modern print domain; fall back to list.
  const print = await exec("launchctl", ["print", `gui/${uid}/${DAEMON_LABEL}`], 4_000);
  if (print.ok || /state\s*=\s*running/i.test(print.stdout) || /pid\s*=\s*\d+/i.test(print.stdout)) {
    const running =
      /state\s*=\s*running/i.test(print.stdout) ||
      /pid\s*=\s*[1-9]\d*/i.test(print.stdout) ||
      (!/state\s*=\s*not running/i.test(print.stdout) && print.ok);
    return {
      loaded: true,
      running: Boolean(running),
      detail: null,
    };
  }

  const list = await exec("launchctl", ["list", DAEMON_LABEL], 4_000);
  if (list.ok) {
    // `launchctl list LABEL` prints "PID Status Label" — "-" PID means loaded but not running.
    const line = list.stdout
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.includes(DAEMON_LABEL));
    const pidTok = line?.split(/\s+/)[0];
    const running = Boolean(pidTok && pidTok !== "-" && /^\d+$/.test(pidTok));
    return { loaded: true, running, detail: null };
  }

  const err = (print.stderr || list.stderr || print.stdout || list.stdout).trim();
  // "Could not find service" → not loaded (expected when plist exists but job isn't bootstrapped).
  if (/could not find|not found|no such process|could not find service/i.test(err)) {
    return { loaded: false, running: false, detail: null };
  }
  return {
    loaded: false,
    running: false,
    detail: err.slice(0, 400) || "launchctl probe failed",
  };
}

function statusBase(
  partial: Omit<HostDaemonStatus, "updatedAt"> & { updatedAt?: number | null },
  now: () => number,
): HostDaemonStatus {
  return {
    ...partial,
    updatedAt: partial.updatedAt ?? now(),
  };
}

/**
 * Probe always-on daemon status. Never installs or loads a service.
 * macOS: detects `~/Library/LaunchAgents/com.rigcode.host.plist` + launchctl loaded state.
 * Linux/Windows: honest unavailable TODO.
 */
export async function hostDaemon(opts: HostDaemonOptions = {}): Promise<HostDaemonResult> {
  void opts.refresh;
  const platform = platformOf(opts.platform);
  const fs = opts.fs ?? defaultFs;
  const exec = opts.exec ?? runQuick;
  const now = opts.now ?? Date.now;
  const unit = DAEMON_LABEL;

  if (platform === "linux") {
    return {
      implemented: true,
      status: statusBase(
        {
          state: "unavailable",
          unit: DAEMON_SYSTEMD_UNIT,
          path: null,
          loaded: null,
          detail:
            "systemd user unit install is not implemented yet. Use host.daemon.generate for a unit preview. TODO: systemctl --user enable --now (never auto-install).",
        },
        now,
      ),
    };
  }

  if (platform === "win32") {
    return {
      implemented: true,
      status: statusBase(
        {
          state: "unavailable",
          unit: null,
          path: null,
          loaded: null,
          detail:
            "Windows Service install is not implemented yet. TODO: Windows Service / Task Scheduler registration (never auto-install).",
        },
        now,
      ),
    };
  }

  if (platform !== "darwin") {
    return {
      implemented: true,
      status: statusBase(
        {
          state: "unavailable",
          unit: null,
          path: null,
          loaded: null,
          detail: `Always-on daemon is not supported on platform "${platform}".`,
        },
        now,
      ),
    };
  }

  const path = plistPath(fs);
  const installed = fs.exists(path);
  if (!installed) {
    return {
      implemented: true,
      status: statusBase(
        {
          state: "not_installed",
          unit,
          path,
          loaded: false,
          detail: `No LaunchAgent at ${path}.\n${generateInstructions(path)}`,
        },
        now,
      ),
    };
  }

  try {
    const uid = opts.uid ?? (typeof process.getuid === "function" ? process.getuid() : 501);
    const probe = await launchctlLoaded(exec, uid);
    if (probe.detail && !probe.loaded) {
      return {
        implemented: true,
        status: statusBase(
          {
            state: "error",
            unit,
            path,
            loaded: false,
            detail: `LaunchAgent plist exists but launchctl probe failed: ${probe.detail}`,
          },
          now,
        ),
      };
    }
    if (!probe.loaded) {
      return {
        implemented: true,
        status: statusBase(
          {
            state: "stopped",
            unit,
            path,
            loaded: false,
            detail: `LaunchAgent plist present at ${path} but not loaded. Run: launchctl load -w ${path}`,
          },
          now,
        ),
      };
    }
    return {
      implemented: true,
      status: statusBase(
        {
          state: probe.running ? "running" : "stopped",
          unit,
          path,
          loaded: true,
          detail: probe.running
            ? `LaunchAgent ${unit} is loaded and running.`
            : `LaunchAgent ${unit} is loaded but not running.`,
        },
        now,
      ),
    };
  } catch (err) {
    return {
      implemented: true,
      status: statusBase(
        {
          state: "error",
          unit,
          path,
          loaded: null,
          detail: `Failed to probe launchctl: ${(err as Error).message}`,
        },
        now,
      ),
    };
  }
}

/** Preview plist / unit text. Never writes or loads. */
export async function hostDaemonGenerate(
  opts: HostDaemonOptions = {},
): Promise<HostDaemonGenerateResult> {
  const platform = platformOf(opts.platform);
  const fs = opts.fs ?? defaultFs;

  if (platform === "darwin") {
    const path = plistPath(fs);
    return {
      kind: "launchd" satisfies HostDaemonUnitKind,
      path,
      unit: DAEMON_LABEL,
      content: renderLaunchAgentPlist({ ...opts, fs }),
      detail: `Preview only — not written. Install with host.daemon.install { confirm: true }, or save to ${path} and run launchctl load -w.`,
      implemented: true,
    };
  }

  if (platform === "linux") {
    const path = join(fs.homedir(), ".config", "systemd", "user", DAEMON_SYSTEMD_UNIT);
    return {
      kind: "systemd",
      path,
      unit: DAEMON_SYSTEMD_UNIT,
      content: renderSystemdUnit(opts),
      detail:
        "Preview only — systemd install is TODO. Do not enable without review. Future: systemctl --user enable --now (never auto-install).",
      implemented: true,
    };
  }

  if (platform === "win32") {
    return {
      kind: "windows_service",
      path: null,
      unit: null,
      content: null,
      detail:
        "Windows Service / Task Scheduler unit generation is not implemented yet. TODO: ship a service definition without auto-install.",
      implemented: true,
    };
  }

  return {
    kind: "none",
    path: null,
    unit: null,
    content: null,
    detail: `No daemon unit format for platform "${platform}".`,
    implemented: true,
  };
}

/**
 * Write user LaunchAgent and optionally `launchctl load`.
 * Refuses unless `confirm: true`. Tests should inject `exec` so load is never real.
 */
export async function hostDaemonInstall(
  args: { confirm: boolean; load?: boolean },
  opts: HostDaemonOptions = {},
): Promise<HostDaemonInstallResult> {
  const platform = platformOf(opts.platform);
  const fs = opts.fs ?? defaultFs;
  const exec = opts.exec ?? runQuick;
  const now = opts.now ?? Date.now;
  const shouldLoad = args.load !== false;

  if (!args.confirm) {
    const status = (await hostDaemon(opts)).status;
    return {
      status,
      written: false,
      loaded: false,
      path: platform === "darwin" ? plistPath(fs) : null,
      detail:
        "Refused: host.daemon.install requires confirm: true. Nothing was written or loaded.",
      implemented: true,
    };
  }

  if (platform === "linux") {
    return {
      status: (await hostDaemon(opts)).status,
      written: false,
      loaded: false,
      path: null,
      detail:
        "systemd user unit install is not implemented yet. Use host.daemon.generate for a preview. TODO: systemctl --user (never auto-install).",
      implemented: true,
    };
  }

  if (platform === "win32") {
    return {
      status: (await hostDaemon(opts)).status,
      written: false,
      loaded: false,
      path: null,
      detail:
        "Windows Service install is not implemented yet. TODO: Windows Service / Task Scheduler (never auto-install).",
      implemented: true,
    };
  }

  if (platform !== "darwin") {
    return {
      status: (await hostDaemon(opts)).status,
      written: false,
      loaded: false,
      path: null,
      detail: `Daemon install is not supported on platform "${platform}".`,
      implemented: true,
    };
  }

  const path = plistPath(fs);
  const content = renderLaunchAgentPlist({ ...opts, fs });
  const logs = logPaths(fs);

  try {
    fs.mkdir(dirname(path), { recursive: true });
    fs.mkdir(dirname(logs.stdout), { recursive: true });
    fs.writeFile(path, content);
  } catch (err) {
    return {
      status: statusBase(
        {
          state: "error",
          unit: DAEMON_LABEL,
          path,
          loaded: false,
          detail: `Failed to write LaunchAgent: ${(err as Error).message}`,
        },
        now,
      ),
      written: false,
      loaded: false,
      path,
      detail: `Failed to write LaunchAgent: ${(err as Error).message}`,
      implemented: true,
    };
  }

  let loaded = false;
  let loadDetail: string | null = null;
  if (shouldLoad) {
    const r = await exec("launchctl", ["load", "-w", path], 8_000);
    loaded = r.ok;
    if (!r.ok) {
      loadDetail =
        (r.stderr || r.stdout).trim().slice(0, 400) ||
        "launchctl load failed (plist was written; load manually if needed)";
    }
  } else {
    loadDetail = `Plist written; load skipped (load: false). Run: launchctl load -w ${path}`;
  }

  const status = (await hostDaemon({ ...opts, fs, exec })).status;
  return {
    status:
      loaded || !shouldLoad
        ? status
        : statusBase(
            {
              state: "error",
              unit: DAEMON_LABEL,
              path,
              loaded: false,
              detail: loadDetail,
            },
            now,
          ),
    written: true,
    loaded,
    path,
    detail: loaded
      ? `Wrote and loaded LaunchAgent at ${path}.`
      : loadDetail,
    implemented: true,
  };
}
