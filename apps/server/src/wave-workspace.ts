import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  BrowserPreviewResult,
  BrowserPreviewSession,
  DevicesListResult,
  DeviceTarget,
  DictationStatusResult,
  ThreadGroupDeleteResult,
  ThreadGroupMutationResult,
  ThreadGroupsListResult,
  ThreadPopOutResult,
  WorkflowDefinition,
  WorkflowsListResult,
} from "@rigcode/contracts";
import { dataDir } from "./config.js";
import type { Store } from "./store.js";

const DEFAULT_PREVIEW_URL = "http://127.0.0.1:3000/";
const MAX_SESSIONS = 32;

type SessionRow = BrowserPreviewSession & { createdAt: number };

/** In-memory preview sessions (process-local; not persisted). */
let sessions: SessionRow[] = [];
/** Last URL successfully resolved for a preview call. */
let lastUrl: string | null = null;

export type OpenPreviewUrl = (url: string) => Promise<boolean>;

let openUrlImpl: OpenPreviewUrl = openUrlInSystemBrowser;

/** List persisted thread groups. */
export function listThreadGroups(
  store: Store,
  _opts?: { refresh?: boolean },
): ThreadGroupsListResult {
  return {
    groups: store.listThreadGroups(),
    implemented: true,
  };
}

/** Create a named thread group; unknown threadIds are skipped. */
export function createThreadGroup(
  store: Store,
  opts: { name: string; threadIds?: string[] },
): ThreadGroupMutationResult {
  return store.createThreadGroup(opts.name, opts.threadIds ?? []);
}

/** Update name and/or membership / pop-out flag; unknown threadIds are skipped. */
export function updateThreadGroup(
  store: Store,
  opts: { id: string; name?: string; threadIds?: string[]; poppedOut?: boolean },
): ThreadGroupMutationResult {
  return store.updateThreadGroup(opts.id, {
    name: opts.name,
    threadIds: opts.threadIds,
    poppedOut: opts.poppedOut,
  });
}

/** Delete a thread group. Throws if missing (caller maps to UserError). */
export function deleteThreadGroup(store: Store, opts: { id: string }): ThreadGroupDeleteResult {
  if (!store.deleteThreadGroup(opts.id)) {
    throw new Error(`Thread group ${opts.id} not found`);
  }
  return { id: opts.id, deleted: true };
}

/**
 * Record a thread / group pop-out for desktop detached windows.
 * Sets `poppedOut` on the group when `groupId` is provided; validates ids exist.
 * The Electron shell opens the BrowserWindow — this command only persists intent.
 */
export function threadPopOut(
  store: Store,
  opts: { threadId?: string; groupId?: string },
): ThreadPopOutResult {
  const threadId = opts.threadId?.trim() || null;
  const groupId = opts.groupId?.trim() || null;
  if (!threadId && !groupId) throw new Error("threadId or groupId is required");

  if (threadId && !store.getThread(threadId)) {
    throw new Error(`Thread ${threadId} not found`);
  }

  let group: ThreadPopOutResult["group"];
  if (groupId) {
    if (!store.getThreadGroup(groupId)) {
      throw new Error(`Thread group ${groupId} not found`);
    }
    const result = store.updateThreadGroup(groupId, { poppedOut: true });
    group = result.group;
  }

  return {
    threadId,
    groupId,
    group,
    poppedOut: true,
    implemented: true,
  };
}

/** Current in-memory preview sessions (newest last). */
export function listBrowserPreviewSessions(): BrowserPreviewSession[] {
  return sessions.map(toPublicSession);
}

/**
 * Open / track a browser preview session.
 * Soft-fails: never throws; OS open failures set `opened: false` but still record the session.
 */
export async function browserPreview(opts?: {
  url?: string;
  threadId?: string;
}): Promise<BrowserPreviewResult> {
  try {
    const url = resolvePreviewUrl(opts?.url, lastUrl);
    lastUrl = url;

    const existing = sessions.find((s) => s.url === url);
    const now = Date.now();
    let session: SessionRow;
    if (existing) {
      existing.active = true;
      existing.createdAt = now;
      if (opts?.threadId !== undefined) existing.threadId = opts.threadId;
      session = existing;
      // Move to end (most recent).
      sessions = [...sessions.filter((s) => s.id !== existing.id), existing];
    } else {
      session = {
        id: randomUUID(),
        url,
        title: null,
        threadId: opts?.threadId ?? null,
        active: true,
        createdAt: now,
      };
      sessions = [...sessions, session];
      if (sessions.length > MAX_SESSIONS) {
        sessions = sessions.slice(sessions.length - MAX_SESSIONS);
      }
    }

    let opened = false;
    try {
      opened = await openUrlImpl(url);
    } catch {
      opened = false;
    }

    return {
      sessions: sessions.map(toPublicSession),
      opened,
      url,
      implemented: true,
    };
  } catch {
    // Absolute soft-fail: never crash the command handler.
    return {
      sessions: sessions.map(toPublicSession),
      opened: false,
      url: lastUrl ?? DEFAULT_PREVIEW_URL,
      implemented: true,
    };
  }
}

/** Best-effort system browser open (macOS `open`, Windows `cmd /c start`, else `xdg-open`). */
export function openUrlInSystemBrowser(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const args =
        process.platform === "darwin"
          ? (["open", url] as const)
          : process.platform === "win32"
            ? (["cmd", "/c", "start", "", url] as const)
            : (["xdg-open", url] as const);
      const [bin, ...rest] = args;
      const child = spawn(bin, rest, { stdio: "ignore", detached: true });
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        try {
          child.unref();
        } catch {
          /* ignore */
        }
        resolve(ok);
      };
      child.once("error", () => done(false));
      child.once("spawn", () => done(true));
      // Some platforms may not emit "spawn"; treat a quick clean close as success.
      child.once("close", (code) => {
        if (code === 0 || code === null) done(true);
        else done(false);
      });
    } catch {
      resolve(false);
    }
  });
}

/** Resolve http(s) preview URL; falls back to last known or default. Exported for tests. */
export function resolvePreviewUrl(raw?: string | null, last?: string | null): string {
  const candidate = (raw?.trim() || last?.trim() || DEFAULT_PREVIEW_URL).trim();
  try {
    const u = new URL(candidate);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return last && isHttpUrl(last) ? last : DEFAULT_PREVIEW_URL;
    }
    return u.href;
  } catch {
    return last && isHttpUrl(last) ? last : DEFAULT_PREVIEW_URL;
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function toPublicSession(row: SessionRow): BrowserPreviewSession {
  return {
    id: row.id,
    url: row.url,
    title: row.title ?? null,
    threadId: row.threadId ?? null,
    active: row.active ?? null,
  };
}

/** Test helper: clear in-memory preview state. */
export function resetBrowserPreviewForTests(): void {
  sessions = [];
  lastUrl = null;
}

/** Test helper: inject / restore the system-open implementation. */
export function setBrowserPreviewOpenerForTests(fn: OpenPreviewUrl | null): void {
  openUrlImpl = fn ?? openUrlInSystemBrowser;
}

export type DeviceExecResult = { code: number; stdout: string; stderr: string };
export type DeviceExec = (bin: string, args: string[]) => Promise<DeviceExecResult>;

function defaultDeviceExec(bin: string, args: string[]): Promise<DeviceExecResult> {
  return new Promise((resolve) => {
    try {
      execFile(
        bin,
        args,
        { timeout: 15_000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, NO_COLOR: "1" } },
        (err, stdout, stderr) => {
          const e = err as (NodeJS.ErrnoException & { killed?: boolean }) | null;
          if (e?.code === "ENOENT") {
            resolve({ code: 127, stdout: "", stderr: `${bin} not found` });
            return;
          }
          resolve({
            code: e ? (typeof e.code === "number" ? e.code : 1) : 0,
            stdout: String(stdout ?? ""),
            stderr: String(stderr ?? ""),
          });
        },
      );
    } catch {
      resolve({ code: 1, stdout: "", stderr: "exec failed" });
    }
  });
}

let deviceExecImpl: DeviceExec = defaultDeviceExec;
/** Optional platform override for tests (default: `process.platform`). */
let devicePlatform: NodeJS.Platform = process.platform;

/** Test helper: inject / restore device discovery exec. */
export function setDeviceExecForTests(fn: DeviceExec | null): void {
  deviceExecImpl = fn ?? defaultDeviceExec;
}

/** Test helper: override platform used for iOS Simulator detection. */
export function setDevicePlatformForTests(platform: NodeJS.Platform | null): void {
  devicePlatform = platform ?? process.platform;
}

/**
 * List USB / simulator / emulator device targets.
 * Soft-fails: missing `xcrun`/`adb` or parse errors → empty list, `implemented: true`.
 */
export async function listDevices(_opts?: { refresh?: boolean }): Promise<DevicesListResult> {
  void _opts?.refresh;
  const devices: DeviceTarget[] = [];
  try {
    devices.push(...(await discoverIosSimulators()));
  } catch {
    /* soft-fail */
  }
  try {
    devices.push(...(await discoverAndroidDevices()));
  } catch {
    /* soft-fail */
  }
  return { devices, implemented: true };
}

async function discoverIosSimulators(): Promise<DeviceTarget[]> {
  if (devicePlatform !== "darwin") return [];
  const r = await deviceExecImpl("xcrun", ["simctl", "list", "devices", "available", "-j"]);
  if (r.code !== 0 || !r.stdout.trim()) return [];
  return parseSimctlDevicesJson(r.stdout);
}

async function discoverAndroidDevices(): Promise<DeviceTarget[]> {
  const r = await deviceExecImpl("adb", ["devices", "-l"]);
  if (r.code !== 0 || !r.stdout.trim()) return [];
  return parseAdbDevicesL(r.stdout);
}

type SimctlDeviceRow = {
  udid?: string;
  name?: string;
  state?: string;
  isAvailable?: boolean;
  deviceTypeIdentifier?: string;
};

/**
 * Parse `xcrun simctl list devices available -j` into DeviceTarget[].
 * Exported for unit tests.
 */
export function parseSimctlDevicesJson(stdout: string): DeviceTarget[] {
  let root: unknown;
  try {
    root = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!root || typeof root !== "object") return [];
  const devicesMap = (root as { devices?: unknown }).devices;
  if (!devicesMap || typeof devicesMap !== "object") return [];

  const out: DeviceTarget[] = [];
  const seen = new Set<string>();
  for (const rows of Object.values(devicesMap as Record<string, unknown>)) {
    if (!Array.isArray(rows)) continue;
    for (const raw of rows) {
      const row = raw as SimctlDeviceRow;
      const udid = typeof row.udid === "string" ? row.udid.trim() : "";
      const name = typeof row.name === "string" ? row.name.trim() : "";
      if (!udid || !name) continue;
      if (row.isAvailable === false) continue;
      if (seen.has(udid)) continue;
      seen.add(udid);

      const typeId =
        typeof row.deviceTypeIdentifier === "string" ? row.deviceTypeIdentifier.toLowerCase() : "";
      const kind =
        /ipad|tablet/.test(typeId) || /ipad/i.test(name)
          ? ("tablet" as const)
          : ("simulator" as const);
      const state = typeof row.state === "string" ? row.state.trim() : "";
      out.push({
        id: udid.slice(0, 128),
        label: name.slice(0, 200),
        kind,
        platform: "ios",
        online: state === "Booted",
      });
    }
  }
  return out;
}

/**
 * Parse `adb devices -l` into DeviceTarget[].
 * Exported for unit tests.
 */
export function parseAdbDevicesL(stdout: string): DeviceTarget[] {
  const out: DeviceTarget[] = [];
  const seen = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^list of devices attached$/i.test(trimmed)) continue;
    // serial STATUS [key:value ...]
    const m = /^(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(trimmed);
    if (!m) continue;
    const serial = m[1]!;
    const status = m[2]!;
    const rest = m[3] ?? "";
    if (status === "offline" && !rest && serial === "*") continue;
    // Skip unauthorized / offline noise? Keep them with online:false.
    if (!/^[a-zA-Z0-9._:-]+$/.test(serial)) continue;
    if (seen.has(serial)) continue;
    seen.add(serial);

    const props: Record<string, string> = {};
    for (const part of rest.split(/\s+/)) {
      const kv = /^([^:]+):(.*)$/.exec(part);
      if (kv) props[kv[1]!] = kv[2]!;
    }
    const model = props.model?.replace(/_/g, " ").trim();
    const product = props.product?.replace(/_/g, " ").trim();
    const label = (model || product || serial).slice(0, 200);
    const isEmulator =
      serial.startsWith("emulator-") ||
      /emulator/i.test(props.device ?? "") ||
      /sdk_gphone/i.test(props.product ?? "");
    out.push({
      id: serial.slice(0, 128),
      label,
      kind: isEmulator ? "emulator" : "phone",
      platform: "android",
      online: status === "device",
    });
  }
  return out;
}

/** Optional override path for `workflows.json` (tests). */
let workflowsFileOverride: string | null = null;

/**
 * Built-in documentation-only workflow entries that describe real Rig flows.
 * Not runnable — stepCount is descriptive until a workflow runner exists.
 */
export const BUILTIN_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: "ship-pr",
    name: "Ship PR",
    description:
      "Commit changes, push the branch, and open a GitHub pull request (Ship dialog / ⌘⇧↩).",
    stepCount: 3,
  },
  {
    id: "handoff-agent",
    name: "Handoff agent",
    description:
      "Hand the current thread to another provider mid-conversation (`thread.handoff`), seeding a notice and optional summary.",
    stepCount: 2,
  },
  {
    id: "browser-preview",
    name: "Browser preview",
    description:
      "Open / track a preview URL in the system browser (`browser.preview`) from Changes or a thread.",
    stepCount: 1,
  },
];

const WORKFLOWS_FILE = () => workflowsFileOverride ?? join(dataDir(), "workflows.json");

type WorkflowsFile = { workflows?: unknown };

/** Soft-parse `workflows.json` from the data dir; returns null when missing/invalid. */
export function loadWorkflowsFromFile(path = WORKFLOWS_FILE()): WorkflowDefinition[] | null {
  try {
    if (!existsSync(path)) return null;
    const raw = JSON.parse(readFileSync(path, "utf8")) as WorkflowsFile;
    if (!Array.isArray(raw.workflows)) return null;
    const out: WorkflowDefinition[] = [];
    for (const item of raw.workflows) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      if (typeof row.id !== "string" || !row.id.trim()) continue;
      if (typeof row.name !== "string" || !row.name.trim()) continue;
      const stepCount =
        typeof row.stepCount === "number" && Number.isFinite(row.stepCount)
          ? Math.max(0, Math.min(10_000, Math.trunc(row.stepCount)))
          : 0;
      const description =
        row.description === null
          ? null
          : typeof row.description === "string"
            ? row.description.slice(0, 2000)
            : null;
      out.push({
        id: row.id.trim().slice(0, 128),
        name: row.name.trim().slice(0, 200),
        description,
        stepCount,
      });
      if (out.length >= 256) break;
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * List workflow catalog entries.
 * Uses `~/.rigcode/workflows.json` when present; otherwise built-in documentation stubs.
 * Soft-fails: never throws. No runner — catalog only.
 */
export function listWorkflows(_opts?: { refresh?: boolean }): WorkflowsListResult {
  void _opts?.refresh;
  try {
    const fromFile = loadWorkflowsFromFile();
    return {
      workflows: fromFile ?? BUILTIN_WORKFLOWS.map((w) => ({ ...w })),
      implemented: true,
    };
  } catch {
    return { workflows: BUILTIN_WORKFLOWS.map((w) => ({ ...w })), implemented: true };
  }
}

/** Test helper: point workflow file load at a temp path (null restores default). */
export function setWorkflowsFileForTests(path: string | null): void {
  workflowsFileOverride = path;
}

export type DictationCapability = "unavailable" | "desktop-speech";

/**
 * Detect whether a desktop Speech shell is present.
 * Server process has no mic; `idle` is only reported when a desktop speech
 * capability signal is found (never fakes `listening`).
 */
export function detectDictationCapability(
  env: NodeJS.ProcessEnv = process.env,
): DictationCapability {
  // Explicit opt-in from the desktop shell (future SpeechRecognition bridge).
  if (env.RIG_DESKTOP === "1" || env.RIG_DICTATION === "1") return "desktop-speech";
  // Electron main / renderer (not the forked Node server, which uses ELECTRON_RUN_AS_NODE).
  if (typeof process.versions.electron === "string" && process.versions.electron.length > 0) {
    return "desktop-speech";
  }
  return "unavailable";
}

let dictationCapabilityOverride: DictationCapability | null = null;

/** Test helper: force dictation capability detection. */
export function setDictationCapabilityForTests(cap: DictationCapability | null): void {
  dictationCapabilityOverride = cap;
}

/**
 * Honest dictation pipeline status.
 * `unavailable` on headless server (no mic); `idle` only when desktop Speech
 * capability is detected. Never reports listening/processing without a bridge.
 */
export function dictationStatus(): DictationStatusResult {
  const cap = dictationCapabilityOverride ?? detectDictationCapability();
  if (cap === "desktop-speech") {
    return {
      state: {
        status: "idle",
        detail:
          "Desktop Speech capability detected, but the microphone dictation bridge is not wired yet. Listening will stay off until a desktop-only speech I/O bridge ships.",
        transcript: null,
      },
      implemented: true,
    };
  }
  return {
    state: {
      status: "unavailable",
      detail:
        "Voice dictation is unavailable on the server (no microphone). A desktop-only SpeechRecognition bridge is planned; this endpoint will report idle when that shell is detected — never fake listening.",
      transcript: null,
    },
    implemented: true,
  };
}
