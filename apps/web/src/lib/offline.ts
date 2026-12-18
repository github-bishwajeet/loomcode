/**
 * Phone app without a connection: it keeps showing what the Mac last sent (projects and threads
 * come from the workspace restore in store.ts, recent messages and the queue are saved here), lets
 * you start threads and write messages, and sends them once the Mac is reachable again.
 */
import type { Command, Thread, ThreadEvent } from "@rigcode/contracts";
import { get, type Queued, selectThread, set, showToast, useRig } from "../store";
import { activeComputer } from "./computers";
import { request } from "./connection";
import { mobile } from "./native";

const DRAFT = "draft-";
export const isDraftId = (id: string) => id.startsWith(DRAFT);
export const draftsOf = (threads: Record<string, Thread>) =>
  Object.fromEntries(Object.entries(threads).filter(([id]) => isDraftId(id)));

const EVENTS_KEY = "rig.phone.events";
const QUEUE_KEY = "rig.phone.queue";
const DRAFTS_KEY = "rig.phone.drafts";
const MAX_THREADS_WITH_EVENTS = 30;
const MAX_EVENTS = 300;

function save() {
  const s = get();
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(draftsOf(s.threads)));
    localStorage.setItem(QUEUE_KEY, JSON.stringify(s.queued));
  } catch {
    // images in queued messages can be large; they stay in memory until sent
  }
  const recent = Object.keys(s.events)
    .map((id) => s.threads[id])
    .filter((t): t is Thread => !!t && !isDraftId(t.id))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_THREADS_WITH_EVENTS);
  const events: Record<string, ThreadEvent[]> = {};
  for (const t of recent) events[t.id] = (s.events[t.id] ?? []).slice(-MAX_EVENTS);
  try {
    localStorage.setItem(EVENTS_KEY, JSON.stringify(events));
  } catch {
    try {
      localStorage.removeItem(EVENTS_KEY); // over quota: projects and threads still restore
    } catch {}
  }
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Call once at startup, before connecting. Does nothing outside the phone app. */
export function installOffline() {
  if (!mobile) return;
  const drafts = read<Record<string, Thread>>(DRAFTS_KEY, {});
  set((s) => ({
    threads: { ...s.threads, ...drafts },
    events: { ...read<Record<string, ThreadEvent[]>>(EVENTS_KEY, {}), ...s.events },
    queued: read<Record<string, Queued[]>>(QUEUE_KEY, {}),
  }));
  useRig.subscribe((s, prev) => {
    if (s.threads === prev.threads && s.events === prev.events && s.queued === prev.queued) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 800);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") save();
  });
}

/** Forget what one Mac sent (when switching to another or forgetting it). */
export function clearPhoneCache() {
  for (const key of [EVENTS_KEY, QUEUE_KEY, DRAFTS_KEY, "rig.workspace"])
    try {
      localStorage.removeItem(key);
    } catch {}
  set({
    server: null,
    providers: [],
    projects: {},
    threads: {},
    events: {},
    queued: {},
    selectedThreadId: null,
  });
}

// ---------- Commands while offline ----------

function notConnected(): Error {
  const c = activeComputer();
  return new Error(
    c
      ? `Not connected to ${c.name}. This works again once it's back online.`
      : "Not connected to a computer. Connect one in Settings to do this.",
  );
}

function patchDraft(id: string, patch: Partial<Thread>) {
  const t = get().threads[id];
  if (!t) throw notConnected();
  const next = { ...t, ...patch, updatedAt: Date.now() };
  set((s) => ({ threads: { ...s.threads, [id]: next } }));
  return next;
}

/**
 * What a command does with no Mac reachable. Threads started offline (drafts) can be set up
 * fully; anything that needs the Mac says so.
 */
export async function offlineRequest(cmd: Command): Promise<unknown> {
  switch (cmd.type) {
    case "thread.create": {
      if (!get().projects[cmd.projectId]) throw notConnected();
      const now = Date.now();
      const thread: Thread = {
        id: `${DRAFT}${crypto.randomUUID()}`,
        projectId: cmd.projectId,
        title: "New thread",
        provider: cmd.provider ?? "claude",
        model: cmd.model ?? null,
        worktree: null,
        archivedAt: null,
        parentThreadId: null,
        sessionId: null,
        mode: "ask",
        status: "idle",
        lastSeq: 0,
        saveTokens: cmd.saveTokens ?? false,
        costUsd: 0,
        tokens: 0,
        createdAt: now,
        updatedAt: now,
      };
      set((s) => ({
        threads: { ...s.threads, [thread.id]: thread },
        events: { ...s.events, [thread.id]: [] },
      }));
      return thread;
    }
    case "thread.history":
      return []; // what's saved is already shown
    case "thread.setMode":
      if (isDraftId(cmd.threadId)) return patchDraft(cmd.threadId, { mode: cmd.mode });
      break;
    case "thread.setProvider":
      if (isDraftId(cmd.threadId))
        return patchDraft(cmd.threadId, { provider: cmd.provider, model: null });
      break;
    case "thread.setModel":
      if (isDraftId(cmd.threadId)) return patchDraft(cmd.threadId, { model: cmd.model });
      break;
    case "thread.rename":
      if (isDraftId(cmd.threadId)) return patchDraft(cmd.threadId, { title: cmd.title.trim() });
      break;
    case "thread.setArchived":
      if (isDraftId(cmd.threadId))
        return patchDraft(cmd.threadId, { archivedAt: cmd.archived ? Date.now() : null });
      break;
    case "thread.delete":
      if (isDraftId(cmd.threadId)) {
        removeLocal(cmd.threadId);
        return;
      }
      break;
  }
  throw notConnected();
}

function removeLocal(id: string) {
  set((s) => {
    const { [id]: _, ...threads } = s.threads;
    const { [id]: __, ...events } = s.events;
    const { [id]: ___, ...queued } = s.queued;
    return {
      threads,
      events,
      queued,
      selectedThreadId: s.selectedThreadId === id ? null : s.selectedThreadId,
    };
  });
}

// ---------- Sending what was written offline ----------

const sending = new Set<string>();

/** Phone app: sends the next queued message of a thread once its agent is free. */
export function drainQueue(threadId: string) {
  if (!mobile) return; // desktop's Composer sends its own queue
  const s = get();
  const thread = s.threads[threadId];
  const next = s.queued[threadId]?.[0];
  if (!thread || !next || thread.status === "running" || s.status !== "connected") return;
  if (isDraftId(threadId) || sending.has(threadId)) return;
  sending.add(threadId);
  request({
    type: "turn.send",
    threadId,
    text: next.text,
    ...(next.images.length ? { images: next.images } : {}),
    clientId: next.id,
  })
    .then(() =>
      set((st) => ({
        queued: {
          ...st.queued,
          [threadId]: (st.queued[threadId] ?? []).filter((q) => q.id !== next.id),
        },
      })),
    )
    // Lost the connection on the way: it stays in the outbox and goes when the computer is back.
    .catch((err: Error) => {
      if (get().status === "connected") showToast(err.message);
    })
    .finally(() => sending.delete(threadId));
}

let syncing = false;

/** Creates threads started offline on the Mac, then sends everything that was queued. */
export async function syncDrafts() {
  if (syncing) return;
  syncing = true;
  try {
    for (const draft of Object.values(draftsOf(get().threads))) {
      if (!get().projects[draft.projectId]) {
        removeLocal(draft.id); // its project is gone from the Mac
        continue;
      }
      try {
        const real = await request<Thread>({
          type: "thread.create",
          projectId: draft.projectId,
          provider: draft.provider,
          model: draft.model,
        });
        if (real.mode !== draft.mode)
          await request({ type: "thread.setMode", threadId: real.id, mode: draft.mode });
        if (draft.title !== "New thread")
          await request({ type: "thread.rename", threadId: real.id, title: draft.title });
        const queue = get().queued[draft.id] ?? [];
        const wasSelected = get().selectedThreadId === draft.id;
        removeLocal(draft.id);
        set((s) => ({
          threads: { ...s.threads, [real.id]: s.threads[real.id] ?? real },
          queued: { ...s.queued, [real.id]: [...(s.queued[real.id] ?? []), ...queue] },
        }));
        if (wasSelected) selectThread(real.id);
      } catch {
        // offline again or refused: keep the draft for the next connection
      }
    }
    for (const id of Object.keys(get().queued)) drainQueue(id);
  } finally {
    syncing = false;
  }
}
