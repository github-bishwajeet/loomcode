import type {
  Command,
  PairSession,
  Project,
  ProviderStatus,
  ServerInfo,
  ServerMessage,
  Thread,
  ThreadEvent,
} from "./types";

export type RigState = {
  status: "idle" | "connecting" | "connected" | "error";
  error?: string;
  projects: Record<string, Project>;
  threads: Record<string, Thread>;
  providers: ProviderStatus[];
  events: Record<string, ThreadEvent[]>;
  streaming: Record<string, string>;
  server: ServerInfo | null;
};

type Listener = () => void;

let ws: WebSocket | null = null;
let nextId = 0;
let retryMs = 500;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let lastSession: PairSession | null = null;
let intentionalClose = false;
let jwtProvider: (() => Promise<string | null>) | null = null;

/** Where reconnects get a fresh Clerk JWT (set by the app when Account is available). */
export function setJwtProvider(fn: (() => Promise<string | null>) | null) {
  jwtProvider = fn;
}

const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const listeners = new Set<Listener>();

let state: RigState = {
  status: "idle",
  projects: {},
  threads: {},
  providers: [],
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
  // The pairing token never expires; a Clerk JWT lasts about a minute, so it's only the fallback.
  if (session.token) q.set("token", session.token);
  else if (session.clerkJwt) q.set("clerkJwt", session.clerkJwt);
  return `ws://${session.host}:${session.port}/ws?${q}`;
}

function clearReconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect() {
  clearReconnect();
  if (!lastSession || intentionalClose) return;
  const wait = retryMs;
  retryMs = Math.min(retryMs * 2, 8_000);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void (async () => {
      if (!lastSession || intentionalClose) return;
      let next = lastSession;
      // Account-only sessions: the JWT from last time has likely expired, so get a fresh one.
      if (!next.token && next.clerkJwt && jwtProvider) {
        const jwt = await jwtProvider().catch(() => null);
        if (jwt) next = { ...next, clerkJwt: jwt };
      }
      if (!lastSession || intentionalClose) return;
      connect(next, { fromRetry: true });
    })();
  }, wait);
}

const sameMac = (a: PairSession | null, b: PairSession) =>
  !!a && a.host === b.host && a.port === b.port && (a.token || "") === (b.token || "");

export function connect(session: PairSession, opts?: { fromRetry?: boolean }) {
  // Already connected (or connecting) to this Mac: keep the socket. Reopening it resets every
  // screen, since the new snapshot replaces the state they render.
  if (
    !opts?.fromRetry &&
    ws &&
    (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) &&
    sameMac(lastSession, session)
  ) {
    lastSession = session;
    return;
  }
  intentionalClose = false;
  lastSession = session;
  clearReconnect();
  if (ws) {
    const old = ws;
    ws = null;
    try {
      old.close();
    } catch {}
  }
  if (!opts?.fromRetry) {
    retryMs = 500;
    setState({ status: "connecting", error: undefined });
  } else {
    setState({ status: "connecting", error: "Reconnecting…" });
  }

  const socket = new WebSocket(wsUrl(session));
  ws = socket;

  socket.onopen = () => {
    if (ws !== socket) return;
    retryMs = 500;
    setState({ status: "connected", error: undefined });
  };

  socket.onmessage = (e) => {
    // A socket being replaced can still deliver a few messages; only the current one counts.
    if (ws !== socket) return;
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
    if (intentionalClose) {
      setState({ status: "idle", error: undefined });
      return;
    }
    setState({ status: "error", error: "Disconnected — retrying…" });
    scheduleReconnect();
  };
}

export function disconnect() {
  intentionalClose = true;
  lastSession = null;
  clearReconnect();
  const socket = ws;
  ws = null;
  try {
    socket?.close();
  } catch {}
  for (const p of pending.values()) p.reject(new Error("Disconnected"));
  pending.clear();
  setState({
    status: "idle",
    projects: {},
    threads: {},
    providers: [],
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
      providers: Array.isArray(msg.providers) ? msg.providers : [],
      server: msg.server,
      // Keep loaded messages through a reconnect (screens then fetch only what's new) instead of
      // blanking them; only threads that are gone are dropped.
      events: Object.fromEntries(Object.entries(state.events).filter(([id]) => threads[id])),
      streaming: {},
      status: "connected",
      error: undefined,
    });
    return;
  }

  if (msg.type === "providers") {
    setState({ providers: msg.providers });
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
    // Same seq twice (history load racing a live event): keep one.
    const next = list.some((e) => e.seq === msg.event.seq)
      ? list.map((e) => (e.seq === msg.event.seq ? msg.event : e))
      : [...list, msg.event].sort((a, b) => a.seq - b.seq);
    setState({
      events: { ...state.events, [msg.event.threadId]: next },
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

export function getLastSession() {
  return lastSession;
}
