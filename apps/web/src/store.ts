import type {
  ImageUpload,
  Project,
  ProviderStatus,
  ServerInfo,
  Thread,
  ThreadEvent,
} from "@rigcode/contracts";
import { toast } from "sonner";
import { create } from "zustand";

/** A message waiting for the agent to finish its turn. */
export type Queued = { id: string; text: string; images: ImageUpload[] };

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
  /** The model's thinking as it streams, until its answer (or a tool call) starts. */
  thinking: Record<string, string>;
  /** Messages written while the agent was busy, sent in order once it's free. Per thread. */
  queued: Record<string, Queued[]>;
  selectedThreadId: string | null;
  /** Main area: the selected thread, or the agents status page. */
  view: "thread" | "agents" | "settings";
  /** Message to scroll to once the thread is shown (from a search hit). */
  focus: { threadId: string; seq: number } | null;
};

export const useRig = create<State>(() => ({
  status: "connecting",
  server: null,
  providers: [],
  projects: {},
  threads: {},
  events: {},
  streaming: {},
  thinking: {},
  queued: {},
  selectedThreadId: localStorage.getItem("rig.selectedThread"),
  view: "thread",
  focus: null,
}));

export const set = useRig.setState;
export const get = useRig.getState;

/** Merges events by seq, keeping order and dropping duplicates. */
export function mergeEvents(a: ThreadEvent[], b: ThreadEvent[]): ThreadEvent[] {
  const bySeq = new Map<number, ThreadEvent>();
  for (const e of a) bySeq.set(e.seq, e);
  for (const e of b) bySeq.set(e.seq, e);
  return [...bySeq.values()].sort((x, y) => x.seq - y.seq);
}

export function selectThread(id: string | null, focusSeq?: number) {
  if (id) localStorage.setItem("rig.selectedThread", id);
  else localStorage.removeItem("rig.selectedThread");
  set({
    selectedThreadId: id,
    view: "thread",
    focus: id && focusSeq ? { threadId: id, seq: focusSeq } : null,
  });
}

export function showToast(message: string, kind: "error" | "info" = "error") {
  if (kind === "error") toast.error(message);
  else toast(message);
}
