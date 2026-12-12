import type { Project, ProviderStatus, ServerInfo, Thread, ThreadEvent } from "@loomcode/contracts";
import { create } from "zustand";

export type ConnStatus = "connecting" | "connected" | "disconnected";

type State = {
  status: ConnStatus;
  server: ServerInfo | null;
  providers: ProviderStatus[];
  projects: Record<string, Project>;
  threads: Record<string, Thread>;
  /** Events for threads the user has opened (others load lazily). */
  events: Record<string, ThreadEvent[]>;
  /** Text being streamed for the current assistant message. */
  streaming: Record<string, string>;
  selectedThreadId: string | null;
  /** Main area: the selected thread, or the agents status page. */
  view: "thread" | "agents";
  toast: { text: string; kind: "error" | "info" } | null;
  /** Message to scroll to once the thread is shown (from a search hit). */
  focus: { threadId: string; seq: number } | null;
};

export const useLoom = create<State>(() => ({
  status: "connecting",
  server: null,
  providers: [],
  projects: {},
  threads: {},
  events: {},
  streaming: {},
  selectedThreadId: localStorage.getItem("loom.selectedThread"),
  view: "thread",
  toast: null,
  focus: null,
}));

export const set = useLoom.setState;
export const get = useLoom.getState;

/** Merges events by seq, keeping order and dropping duplicates. */
export function mergeEvents(a: ThreadEvent[], b: ThreadEvent[]): ThreadEvent[] {
  const bySeq = new Map<number, ThreadEvent>();
  for (const e of a) bySeq.set(e.seq, e);
  for (const e of b) bySeq.set(e.seq, e);
  return [...bySeq.values()].sort((x, y) => x.seq - y.seq);
}

export function selectThread(id: string | null, focusSeq?: number) {
  if (id) localStorage.setItem("loom.selectedThread", id);
  else localStorage.removeItem("loom.selectedThread");
  set({
    selectedThreadId: id,
    view: "thread",
    focus: id && focusSeq ? { threadId: id, seq: focusSeq } : null,
  });
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function showToast(message: string, kind: "error" | "info" = "error") {
  clearTimeout(toastTimer);
  set({ toast: { text: message, kind } });
  toastTimer = setTimeout(() => set({ toast: null }), 5000);
}
