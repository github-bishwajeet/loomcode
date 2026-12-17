/**
 * Keeps the computer from falling asleep while Rig has work to do, so a request sent from the
 * phone actually runs:
 * - while an agent turn is running, on battery too (a half-done change is worse than a bit of
 *   battery);
 * - while the relay is on and "keep awake" is set, but only when plugged in on a Mac, so
 *   paired phones can reach it any time without draining the battery.
 *
 * macOS uses `caffeinate` (tied to this process with -w, so it can't outlive Rig). Windows holds
 * SetThreadExecutionState in a small PowerShell process. A closed MacBook lid still sleeps
 * unless it's plugged into power and a display; the OS decides that.
 */
import { type ChildProcess, spawn } from "node:child_process";

let busy = 0;
let remote = false;
let child: ChildProcess | null = null;
let flags = "";

const log = (m: string) => console.log(`[rig:awake] ${m}`);

function apply() {
  let want = "";
  if (process.platform === "darwin") {
    // -i: no idle sleep on any power. -s: no system sleep while on AC power.
    want = busy > 0 ? "-i" : remote ? "-s" : "";
  } else if (process.platform === "win32") {
    want = busy > 0 || remote ? "on" : "";
  }
  if (want === flags && (want === "" || (child && child.exitCode === null))) return;
  child?.kill();
  child = null;
  flags = want;
  if (!want) return;
  try {
    if (process.platform === "darwin") {
      child = spawn("/usr/bin/caffeinate", [want, "-w", String(process.pid)], { stdio: "ignore" });
    } else {
      // ES_CONTINUOUS | ES_SYSTEM_REQUIRED, held until this PowerShell exits.
      const script =
        "Add-Type -Name P -Namespace W -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'; [W.P]::SetThreadExecutionState(0x80000001) | Out-Null; while ($true) { Start-Sleep -Seconds 3600 }";
      child = spawn(
        "powershell.exe",
        ["-NoProfile", "-WindowStyle", "Hidden", "-Command", script],
        {
          stdio: "ignore",
          windowsHide: true,
        },
      );
    }
    child.on("error", () => {
      child = null;
    });
    child.unref();
  } catch (e) {
    log(`couldn't keep this computer awake: ${(e as Error).message}`);
    child = null;
  }
}

let turnsListener: ((n: number) => void) | null = null;
/** The cloud computer stops itself when idle; it listens here. */
export function onRunningTurns(fn: (n: number) => void) {
  turnsListener = fn;
}

/** Number of agent turns running right now. */
export function setRunningTurns(n: number) {
  if (n === busy) return;
  busy = n;
  turnsListener?.(n);
  apply();
}

/** Whether paired phones should be able to reach this computer at any time. */
export function setRemoteAwake(on: boolean) {
  if (on === remote) return;
  remote = on;
  apply();
}

export function stopKeepAwake() {
  busy = 0;
  remote = false;
  apply();
}
