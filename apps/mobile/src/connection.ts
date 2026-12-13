import type { Command, PairSession, ServerMessage, Thread, ThreadEvent, Project, ServerInfo } from "./types";

export type RigState = {
  status: "idle" | "connecting" | "connected" | "error";
  error?: string;
  projects: Record<string, Project>;
  threads: Record<string, Thread>;
  events: Record<string, ThreadEvent[]>;
  streaming: Record<string, string>;
  server: ServerInfo | null;
};

type Listener = () => void;

let ws: WebSocket | null = null;
let nextId = 0;
const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const listeners = new Set<Listener>();

let state: RigState = {
  status: "idle",
  projects: {},
  threads: {},
  events: {},
  streaming: {},
  server: null,
};

export function getState() {
  return state;
}

export function subscribe(fn: Listener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function setState(patch: Partial<RigState>) {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

export function wsUrl(session: PairSession) {
  const q = new URLSearchParams();
  if (session.clerkJwt) q.set("clerkJwt", session.clerkJwt);
  else q.set("token", session.token);
  return `ws://${session.host}:${session.port}/ws?${q}`;
}

export function connect(session: PairSession) {
  disconnect();
  setState({ status: "connecting", error: undefined });
  const socket = new WebSocket(wsUrl(session));
  ws = socket;

  socket.onopen = () => {
    if (ws !== socket) return;
    setState({ status: "connected", error: undefined });
  };

  socket.onmessage = (e) => {
    const msg = JSON.parse(String(e.data)) as ServerMessage;
    onMessage(msg);
  };

  socket.onerror = () => {
    if (ws !== socket) return;
    setState({ status: "error", error: "WebSocket error" });
  };

  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    for (const p of pending.values()) p.reject(new Error("Disconnected"));
    pending.clear();
    setState({ status: "error", error: "Disconnected from Rig desktop" });
  };
}

export function disconnect() {
  const socket = ws;
  ws = null;
  socket?.close();
  for (const p of pending.values()) p.reject(new Error("Disconnected"));
  pending.clear();
  setState({
    status: "idle",
    projects: {},
    threads: {},
    events: {},
    streaming: {},
    server: null,
    error: undefined,
  });
}

function onMessage(msg: ServerMessage) {
  if (msg.type === "ack") {
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error));
    return;
  }

  if (msg.type === "snapshot") {
    const projects: Record<string, Project> = {};
    for (const p of msg.projects) projects[p.id] = p;
    const threads: Record<string, Thread> = {};
    for (const t of msg.threads) threads[t.id] = t;
    setState({
      projects,
      threads,
      server: msg.server,
      events: {},
      streaming: {},
      status: "connected",
    });
    return;
  }

  if (msg.type === "project.upserted") {
    setState({ projects: { ...state.projects, [msg.project.id]: msg.project } });
    return;
  }
  if (msg.type === "project.removed") {
    const projects = { ...state.projects };
    delete projects[msg.projectId];
    setState({ projects });
    return;
  }
  if (msg.type === "thread.upserted") {
    setState({ threads: { ...state.threads, [msg.thread.id]: msg.thread } });
    return;
  }
  if (msg.type === "thread.removed") {
    const threads = { ...state.threads };
    delete threads[msg.threadId];
    setState({ threads });
    return;
  }
  if (msg.type === "event") {
    const list = state.events[msg.event.threadId] ?? [];
    setState({
      events: { ...state.events, [msg.event.threadId]: [...list, msg.event] },
      streaming: { ...state.streaming, [msg.event.threadId]: "" },
    });
    return;
  }
  if (msg.type === "delta") {
    if (msg.reasoning) return;
    const prev = state.streaming[msg.threadId] ?? "";
    setState({
      streaming: { ...state.streaming, [msg.threadId]: prev + msg.text },
    });
  }
}

export function request<T = unknown>(command: Command): Promise<T> {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    return Promise.reject(new Error("Not connected"));
  }
  const id = `m${++nextId}`;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, {
      resolve: (v) => resolve(v as T),
      reject,
    });
    ws!.send(JSON.stringify({ id, command }));
  });
}

export async function loadThread(threadId: string) {
  const after = state.events[threadId]?.at(-1)?.seq ?? 0;
  const events = await request<ThreadEvent[]>({
    type: "thread.history",
    threadId,
    afterSeq: after,
  });
  const prev = state.events[threadId] ?? [];
  const bySeq = new Map(prev.map((e) => [e.seq, e]));
  for (const e of events) bySeq.set(e.seq, e);
  const merged = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  setState({ events: { ...state.events, [threadId]: merged } });
}
