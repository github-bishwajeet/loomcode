import type {
  Command,
  ServerLocation,
  ServerMessage,
  ThreadEvent,
  ThreadGroupsListResult,
} from "@rigcode/contracts";
import { applyPopOutSelection, bootPopOutParams } from "./pop-out-params";
import { get, mergeEvents, selectThread, set, showToast } from "../store";
import { notify } from "./settings";

export type InstallProgressMsg = Extract<ServerMessage, { type: "providers.installProgress" }>;
const installListeners = new Set<(msg: InstallProgressMsg) => void>();

/** Live install/upgrade progress from `providers.install`. */
export function onInstallProgress(fn: (msg: InstallProgressMsg) => void) {
  installListeners.add(fn);
  return () => installListeners.delete(fn);
}

let ws: WebSocket | null = null;
let retryMs = 500;
let nextId = 0;
const loading = new Set<string>();
const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
/** Commands issued before the socket is open (e.g. Sync/Usage on refresh). */
const deferred: {
  command: Command;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}[] = [];

async function locateServer(): Promise<string> {
  const res = await fetch("/__rig/server");
  if (!res.ok) throw new Error("server not running");
  return ((await res.json()) as ServerLocation).wsUrl;
}

function rejectInflight(message: string) {
  for (const p of pending.values()) p.reject(new Error(message));
  pending.clear();
  for (const d of deferred.splice(0)) d.reject(new Error(message));
}

function sendCommand(
  command: Command,
  resolve: (v: unknown) => void,
  reject: (e: Error) => void,
) {
  const socket = ws;
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    deferred.push({ command, resolve, reject });
    return;
  }
  const id = String(++nextId);
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, command }));
}

function flushDeferred() {
  if (!ws || ws.readyState !== WebSocket.OPEN || !deferred.length) return;
  const batch = deferred.splice(0);
  for (const d of batch) sendCommand(d.command, d.resolve, d.reject);
}

export async function connect() {
  set({ status: get().status === "connected" ? "connected" : "connecting" });
  let url: string;
  try {
    url = await locateServer();
  } catch {
    return scheduleReconnect();
  }
  const socket = new WebSocket(url);
  ws = socket;
  socket.onopen = () => {
    if (ws !== socket) return;
    flushDeferred();
  };
  socket.onmessage = (e) => onMessage(JSON.parse(e.data) as ServerMessage);
  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    rejectInflight("Disconnected from Rig server");
    queued.clear();
    set({ status: "disconnected", streaming: {}, thinking: {} });
    scheduleReconnect();
  };
}

type TerminalMessage = Extract<ServerMessage, { type: "terminal.output" | "terminal.exit" }>;
const terminalListeners = new Map<string, Set<(msg: TerminalMessage) => void>>();

/** Output and exit of one terminal. Returns the unsubscribe function. */
export function onTerminal(id: string, fn: (msg: TerminalMessage) => void) {
  const set = terminalListeners.get(id) ?? new Set();
  set.add(fn);
  terminalListeners.set(id, set);
  return () => {
    set.delete(fn);
    if (!set.size) terminalListeners.delete(id);
  };
}

/**
 * Deltas arrive many times per frame. They're queued and applied once per frame, so a long reply
 * re-renders at most 60 times a second instead of once per token.
 */
const queued = new Map<string, { text: string; thinking: string }>();
let flushScheduled = false;

function queueDelta(threadId: string, text: string, reasoning: boolean) {
  const q = queued.get(threadId) ?? { text: "", thinking: "" };
  if (reasoning) q.thinking += text;
  else q.text += text;
  queued.set(threadId, q);
  if (flushScheduled) return;
  flushScheduled = true;
  // rAF pauses in a hidden window; the timeout keeps text flowing there too.
  const flush = () => {
    if (!flushScheduled) return;
    flushScheduled = false;
    clearTimeout(timer);
    if (!queued.size) return;
    const batch = [...queued];
    queued.clear();
    set((s) => {
      const streaming = { ...s.streaming };
      const thinking = { ...s.thinking };
      for (const [id, q] of batch) {
        if (q.text) {
          streaming[id] = (streaming[id] ?? "") + q.text;
          thinking[id] = ""; // the answer started
        }
        if (q.thinking) thinking[id] = (thinking[id] ?? "") + q.thinking;
      }
      return { streaming, thinking };
    });
  };
  const timer = setTimeout(flush, 50);
  requestAnimationFrame(flush);
}

/** A system notification when a turn ends or waits for approval while Rig is in the background. */
function notifyAbout(e: ThreadEvent) {
  const thread = get().threads[e.threadId];
  if (!thread) return;
  const agent = get().providers.find((p) => p.id === thread.provider)?.name ?? "The agent";
  let body: string;
  if (e.type === "approval.requested")
    body = `${agent} needs your approval: ${e.title ?? e.toolName}`;
  else if (e.type === "turn.completed")
    body =
      e.outcome === "success"
        ? `${agent} finished.`
        : e.outcome === "error"
          ? `${agent} stopped with an error.`
          : `${agent} was stopped.`;
  else return;
  void notify(thread.title, body, () => selectThread(thread.id));
}

function scheduleReconnect() {
  if (get().status !== "connecting") set({ status: "disconnected" });
  setTimeout(connect, retryMs);
  retryMs = Math.min(retryMs * 2, 5000);
}

export function request<T = unknown>(command: Command): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    sendCommand(command, resolve as (v: unknown) => void, reject);
  });
}

/** Like request(), but shows failures as a toast instead of throwing. */
export async function run<T = unknown>(command: Command): Promise<T | undefined> {
  try {
    return await request<T>(command);
  } catch (e) {
    showToast((e as Error).message);
    return undefined;
  }
}

/** Highest seq N such that events 1..N are all present. */
function contiguousSeq(list: ThreadEvent[]): number {
  let n = 0;
  for (const e of list) {
    if (e.seq !== n + 1) break;
    n = e.seq;
  }
  return n;
}

export async function loadThread(threadId: string) {
  const known = get().events[threadId];
  const afterSeq = known ? contiguousSeq(known) : 0;
  if (!known) set((s) => ({ events: { ...s.events, [threadId]: [] } }));
  loading.add(threadId);
  try {
    const events = await request<ThreadEvent[]>({ type: "thread.history", threadId, afterSeq });
    set((s) => ({
      events: { ...s.events, [threadId]: mergeEvents(s.events[threadId] ?? [], events) },
    }));
  } catch {
    // will retry on reconnect
  } finally {
    loading.delete(threadId);
  }
}

/** Pull persisted thread groups after connect / snapshot. */
export async function refreshThreadGroups() {
  try {
    const result = await request<ThreadGroupsListResult>({ type: "threadGroups.list" });
    set({ threadGroups: result.groups });
    const selected = get().selectedGroupId;
    if (selected && !result.groups.some((g) => g.id === selected)) {
      set({ selectedGroupId: null });
    }
    // Detached windows deep-link via ?threadId= / ?groupId= once groups are known.
    if (bootPopOutParams()?.popout) applyPopOutSelection();
  } catch {
    // Groups are optional chrome; ignore until the next snapshot.
  }
}

function onMessage(msg: ServerMessage) {
  switch (msg.type) {
    case "snapshot": {
      retryMs = 500;
      set({
        status: "connected",
        server: msg.server,
        providers: msg.providers,
        projects: Object.fromEntries(msg.projects.map((p) => [p.id, p])),
        threads: Object.fromEntries(msg.threads.map((t) => [t.id, t])),
      });
      // Drop cached events for deleted threads; catch up on the rest.
      const { events, selectedThreadId, threads } = get();
      const kept = Object.fromEntries(Object.entries(events).filter(([id]) => threads[id]));
      set({ events: kept });
      for (const id of Object.keys(kept)) void loadThread(id);
      if (selectedThreadId && !threads[selectedThreadId]) set({ selectedThreadId: null });
      void refreshThreadGroups();
      // Prefer query deep-link over the last locally selected thread in pop-out windows.
      if (bootPopOutParams()?.popout) applyPopOutSelection();
      return;
    }
    case "threadGroups.updated":
      set({ threadGroups: msg.groups });
      if (bootPopOutParams()?.popout) applyPopOutSelection();
      return;
    case "project.upserted":
      set((s) => ({ projects: { ...s.projects, [msg.project.id]: msg.project } }));
      return;
    case "project.removed":
      set((s) => {
        const { [msg.projectId]: _, ...projects } = s.projects;
        return { projects };
      });
      return;
    case "thread.upserted":
      set((s) => ({ threads: { ...s.threads, [msg.thread.id]: msg.thread } }));
      return;
    case "thread.removed":
      set((s) => {
        const { [msg.threadId]: _, ...threads } = s.threads;
        const { [msg.threadId]: __, ...events } = s.events;
        return {
          threads,
          events,
          selectedThreadId: s.selectedThreadId === msg.threadId ? null : s.selectedThreadId,
        };
      });
      return;
    case "event": {
      const { threadId, type, seq } = msg.event;
      const clearsStream =
        type === "assistant.text" ||
        type === "tool.call" ||
        type === "reasoning.text" ||
        type === "turn.completed";
      // The finished event carries the full text, so queued deltas for it are stale.
      if (clearsStream) queued.delete(threadId);
      set((s) => {
        const known = s.events[threadId];
        const streaming = clearsStream ? { ...s.streaming, [threadId]: "" } : s.streaming;
        const thinking = clearsStream ? { ...s.thinking, [threadId]: "" } : s.thinking;
        if (!known) return { streaming, thinking }; // not opened yet; loaded on demand
        return {
          streaming,
          thinking,
          events: { ...s.events, [threadId]: mergeEvents(known, [msg.event]) },
        };
      });
      if (type === "turn.completed" || type === "approval.requested") notifyAbout(msg.event);
      if (
        type === "turn.completed" &&
        msg.event.type === "turn.completed" &&
        msg.event.outcome === "error" &&
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        document.hasFocus()
      ) {
        const line = (msg.event.message ?? "Turn failed").split("\n")[0]?.trim();
        if (line) showToast(line, "error");
      }
      const list = get().events[threadId];
      // A gap means we missed something (e.g. during a reconnect): fetch it.
      if (list && contiguousSeq(list) < seq && !loading.has(threadId)) void loadThread(threadId);
      return;
    }
    case "providers": {
      const prev = get().providers;
      set({ providers: msg.providers });
      // Surface a sign-out that happened in the background (expired token, revoked login).
      for (const next of msg.providers) {
        if (!next.supported || next.ready || next.signedIn !== false) continue;
        const before = prev.find((p) => p.id === next.id);
        if (!before?.ready && before?.signedIn !== true) continue;
        showToast(
          `${next.name} is no longer signed in${next.fix ? `. Run: ${next.fix}` : "."}`,
          "error",
        );
      }
      return;
    }
    case "providers.installProgress":
      for (const fn of installListeners) fn(msg);
      return;
    case "delta":
      queueDelta(msg.threadId, msg.text, msg.reasoning === true);
      return;
    case "terminal.output":
    case "terminal.exit":
      for (const fn of terminalListeners.get(msg.id) ?? []) fn(msg);
      return;
    case "ack": {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(Object.assign(new Error(msg.error), { code: msg.code }));
      return;
    }
  }
}
