import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProviderId } from "@rigcode/contracts";
import { dataDir } from "../config.js";

/**
 * Setup one-liners Rig can run itself. Installs are non-interactive; sign-in CLIs
 * open a browser and exit when auth finishes. Must stay aligned with desktop allowlists.
 */
const INSTALLABLE = [
  /^npm install -g @openai\/codex(@latest)?$/,
  /^npm install -g @google\/gemini-cli(@latest)?$/,
  /^npm install -g opencode-ai(@latest)?$/,
  /^npm install -g @earendil-works\/pi-coding-agent(@latest)?( pi-acp(@latest)?)?$/,
  /^npm install -g pi-acp(@latest)?$/,
  /^curl https:\/\/cursor\.com\/install -fsS \| bash$/,
  /^curl -fsSL https:\/\/cli\.kiro\.dev\/install \| bash$/,
  /^curl -fsSL https:\/\/fx\.sh\/setup\.sh \| bash$/,
  /^fx upgrade$/,
  /^curl -fsSL https:\/\/x\.ai\/cli\/install\.sh \| bash$/,
  /^grok update$/,
  /^curl -fsSL https:\/\/dev\.meta\.ai\/install\.sh \| sh$/,
  /^npm install -g @brokkai\/muse-acp(@latest)?$/,
  /^curl -fsSL https:\/\/dev\.meta\.ai\/install\.sh \| sh && npm install -g @brokkai\/muse-acp(@latest)?$/,
  /^curl -fsSL https:\/\/antigravity\.google\/cli\/install\.sh \| bash$/,
  /^cursor-agent update$/,
];

const SIGN_IN = [
  /^cursor-agent login$/,
  /^claude auth login$/,
  /^'\/[^']+\/claude' auth login$/,
  /^codex login$/,
  /^opencode auth login$/,
  /^kiro-cli login$/,
  /^fx login$/,
  /^grok login$/,
  // Pi / Muse / Antigravity sign-in is interactive — Terminal only, like Gemini.
];

/** Same allowlist as apps/desktop `SETUP_COMMANDS` — only these may open in Terminal. */
const TERMINAL_SETUP = [
  /^xcode-select --install$/,
  /^claude auth login$/,
  /^claude auth logout$/,
  /^'\/[^']*\/claude' auth login$/,
  /^'\/[^']*\/claude' auth logout$/,
  /^codex login$/,
  /^codex logout$/,
  /^gemini$/,
  /^pi$/,
  /^muse$/,
  /^agy$/,
  /^opencode auth login$/,
  /^opencode auth logout$/,
  /^kiro-cli (login|logout)$/,
  /^fx (login|logout|upgrade)$/,
  /^grok (login|logout|update)$/,
  /^cursor-agent (login|logout|update)$/,
  /^npm install -g (@openai\/codex|@google\/gemini-cli|opencode-ai)(@latest)?$/,
  /^npm install -g @earendil-works\/pi-coding-agent(@latest)?( pi-acp(@latest)?)?$/,
  /^npm install -g pi-acp(@latest)?$/,
  /^npm install -g @brokkai\/muse-acp(@latest)?$/,
  /^curl https:\/\/cursor\.com\/install -fsS \| bash$/,
  /^curl -fsSL https:\/\/cli\.kiro\.dev\/install \| bash$/,
  /^curl -fsSL https:\/\/fx\.sh\/setup\.sh \| bash$/,
  /^curl -fsSL https:\/\/x\.ai\/cli\/install\.sh \| bash$/,
  /^curl -fsSL https:\/\/dev\.meta\.ai\/install\.sh \| sh$/,
  /^curl -fsSL https:\/\/dev\.meta\.ai\/install\.sh \| sh && npm install -g @brokkai\/muse-acp(@latest)?$/,
  /^curl -fsSL https:\/\/antigravity\.google\/cli\/install\.sh \| bash$/,
];

export function isTerminalSetupCommand(command: string | null | undefined): command is string {
  if (!command) return false;
  return TERMINAL_SETUP.some((re) => re.test(command.trim()));
}

export function isInAppInstallCommand(command: string | null | undefined): command is string {
  if (!command) return false;
  return INSTALLABLE.some((re) => re.test(command.trim()));
}

export function isInAppSignInCommand(command: string | null | undefined): command is string {
  if (!command) return false;
  return SIGN_IN.some((re) => re.test(command.trim()));
}

export function isInAppSetupCommand(command: string | null | undefined): command is string {
  return isInAppInstallCommand(command) || isInAppSignInCommand(command);
}

export type InstallProgress = {
  status: "running" | "done" | "error";
  percent?: number | null;
  line?: string;
  error?: string;
};

type Running = { proc: ChildProcess; providerId: ProviderId };

const active = new Map<ProviderId, Running>();

/** Parse a rough percent from npm/curl output when present. */
function parsePercent(line: string): number | null {
  const m =
    /(\d{1,3})%\s*(?:download|fetched|complete|progress)?/i.exec(line) ??
    /\[\s*[=#>-]*\s*\]\s*(\d{1,3})%/i.exec(line) ??
    /(\d{1,3})\s*%/.exec(line);
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.min(99, Math.max(0, n)) : null;
}

function openUrlOnce() {
  let opened = false;
  return (line: string) => {
    if (opened || process.platform !== "darwin") return;
    // Prefer auth/login URLs so we don't open docs links from the same stream.
    const m =
      /https?:\/\/[^\s"'<>]+(?:login|auth|oauth|device|signin|sign-in|cli)[^\s"'<>]*/i.exec(line) ??
      /https?:\/\/[^\s"'<>]+/i.exec(line);
    if (!m?.[0]) return;
    const url = m[0].replace(/[.,;:)]+$/, "");
    opened = true;
    spawn("open", [url], { stdio: "ignore", detached: true }).unref();
  };
}

/**
 * Opens macOS Terminal and runs an allowlisted setup command (via a .command file).
 * Used when the web UI has no Electron bridge (e.g. `bun run dev` in a browser).
 */
export function openSetupInTerminal(command: string): Promise<void> {
  const cmd = command.trim();
  if (!isTerminalSetupCommand(cmd)) {
    return Promise.reject(new Error("This step isn't something Rig can open in Terminal."));
  }
  if (process.platform !== "darwin") {
    return Promise.reject(new Error("Opening Terminal is only supported on macOS."));
  }
  const dir = join(dataDir(), "setup");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "rig-setup.command");
  const escaped = cmd.replace(/["$`\\]/g, "\\$&");
  writeFileSync(
    file,
    `#!/bin/zsh -l
clear
echo "Rig setup: ${escaped}"
echo
${cmd}
echo
echo "Finished. Close this window and go back to Rig; it notices the change by itself."
`,
  );
  chmodSync(file, 0o755);
  return new Promise((resolve, reject) => {
    const child = spawn("open", [file], { stdio: "ignore", detached: true });
    child.once("error", (err) => reject(new Error(err.message || "Couldn't open Terminal.")));
    child.once("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error("Couldn't open Terminal."));
    });
    child.unref();
  });
}

/**
 * Runs an allowlisted install or sign-in command, streaming progress via `onProgress`.
 * Sign-in CLIs typically open a browser; we also `open` any auth URL they print.
 */
export function runProviderInstall(
  providerId: ProviderId,
  command: string,
  onProgress: (p: InstallProgress) => void,
): Promise<void> {
  const cmd = command.trim();
  const signingIn = isInAppSignInCommand(cmd);
  if (!isInAppSetupCommand(cmd)) {
    return Promise.reject(
      new Error("This step isn't something Rig can run automatically yet."),
    );
  }
  if (active.has(providerId)) {
    return Promise.reject(new Error("That setup step is already running."));
  }

  return new Promise((resolve, reject) => {
    const startLine = signingIn ? "Opening sign-in…" : "Starting…";
    onProgress({ status: "running", percent: 2, line: startLine });
    // login shell so PATH matches Terminal for this user.
    const proc = spawn(
      process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : "/bin/zsh",
      process.platform === "win32" ? ["/d", "/s", "/c", cmd] : ["-lc", cmd],
      { env: process.env, stdio: ["ignore", "pipe", "pipe"] },
    );
    active.set(providerId, { proc, providerId });

    let percent = 2;
    let lastLine = startLine;
    let lineCount = 0;
    const maybeOpen = openUrlOnce();
    const bump = (raw: string) => {
      for (const part of raw.split(/\r?\n/)) {
        const line = part.replace(/\r/g, "").trim();
        if (!line) continue;
        lineCount++;
        lastLine = line.length > 160 ? `${line.slice(0, 157)}…` : line;
        maybeOpen(line);
        if (signingIn) {
          // Auth waits on the browser — keep the bar moving gently, never claim done early.
          if (/browser|open the|visit|login|waiting|device code|authenticate/i.test(line))
            percent = Math.max(percent, 35);
          else percent = Math.min(85, Math.max(percent, 8 + lineCount));
        } else {
          const parsed = parsePercent(line);
          if (parsed != null) percent = Math.max(percent, parsed);
          else percent = Math.min(92, Math.max(percent, 4 + lineCount * 2));
        }
        onProgress({ status: "running", percent, line: lastLine });
      }
    };

    proc.stdout?.on("data", (buf: Buffer) => bump(buf.toString()));
    proc.stderr?.on("data", (buf: Buffer) => bump(buf.toString()));

    // If the CLI opens the browser without printing much, still nudge the UI.
    if (signingIn) {
      setTimeout(() => {
        if (!active.has(providerId)) return;
        onProgress({
          status: "running",
          percent: Math.max(percent, 25),
          line: lastLine === startLine ? "Finish signing in in your browser…" : lastLine,
        });
      }, 1500);
    }

    proc.once("error", (err) => {
      active.delete(providerId);
      const error = err.message || "Couldn't start that step.";
      onProgress({ status: "error", percent, line: lastLine, error });
      reject(new Error(error));
    });

    proc.once("close", (code, signal) => {
      active.delete(providerId);
      if (code === 0) {
        onProgress({
          status: "done",
          percent: 100,
          line: signingIn ? "Signed in." : "Installed.",
        });
        resolve();
        return;
      }
      const error =
        signal != null
          ? `${signingIn ? "Sign-in" : "Install"} stopped (${signal}).`
          : `${signingIn ? "Sign-in" : "Install"} failed${code != null ? ` (exit ${code})` : ""}. ${lastLine}`;
      onProgress({ status: "error", percent, line: lastLine, error });
      reject(new Error(error));
    });
  });
}
