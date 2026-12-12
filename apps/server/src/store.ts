import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type {
  ApprovalMode,
  EventBody,
  Project,
  ProviderId,
  Thread,
  ThreadEvent,
  ThreadStatus,
} from "@rigcode/contracts";

const MIGRATIONS: string[] = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE threads (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    provider TEXT NOT NULL,
    session_id TEXT,
    mode TEXT NOT NULL DEFAULT 'ask',
    status TEXT NOT NULL DEFAULT 'idle',
    last_seq INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(thread_id, seq)
  );
  `,
  // v2: multi-provider (provider column already existed; every old thread is Claude)
  `ALTER TABLE threads ADD COLUMN model TEXT;`,
  // v3: optional worktree per thread
  `ALTER TABLE threads ADD COLUMN worktree_path TEXT;
   ALTER TABLE threads ADD COLUMN worktree_branch TEXT;
   ALTER TABLE threads ADD COLUMN worktree_base TEXT;`,
  // v4: archived threads (hidden from the list, kept with their history)
  `ALTER TABLE threads ADD COLUMN archived_at INTEGER;`,
  // v5: lifetime token/cost totals (session_* track the agent's cumulative counters)
  `ALTER TABLE threads ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0;
   ALTER TABLE threads ADD COLUMN tokens INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE threads ADD COLUMN usage_session_id TEXT;
   ALTER TABLE threads ADD COLUMN usage_session_cost REAL NOT NULL DEFAULT 0;
   ALTER TABLE threads ADD COLUMN usage_session_tokens INTEGER NOT NULL DEFAULT 0;`,
];

type ThreadRow = {
  id: string;
  project_id: string;
  title: string;
  provider: string;
  model: string | null;
  worktree_path: string | null;
  worktree_branch: string | null;
  worktree_base: string | null;
  archived_at: number | null;
  session_id: string | null;
  mode: string;
  status: string;
  last_seq: number;
  cost_usd: number | null;
  tokens: number | null;
  usage_session_id: string | null;
  usage_session_cost: number | null;
  usage_session_tokens: number | null;
  created_at: number;
  updated_at: number;
};

const toThread = (r: ThreadRow): Thread => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  provider: r.provider as ProviderId,
  model: r.model,
  worktree:
    r.worktree_path && r.worktree_branch
      ? { path: r.worktree_path, branch: r.worktree_branch, baseBranch: r.worktree_base }
      : null,
  archivedAt: r.archived_at,
  sessionId: r.session_id,
  mode: r.mode as ApprovalMode,
  status: r.status as ThreadStatus,
  lastSeq: r.last_seq,
  costUsd: r.cost_usd ?? 0,
  tokens: r.tokens ?? 0,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const DEFAULT_TITLE = "New thread";

export class Store {
  readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(
      "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
    );
    this.migrate();
  }

  /** Runs fn inside a transaction (node:sqlite has no transaction helper). */
  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private migrate() {
    const { user_version: current } = this.db.prepare("PRAGMA user_version").get() as {
      user_version: number;
    };
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.tx(() => {
        this.db.exec(MIGRATIONS[v] as string);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
      });
    }
    // Threads that predate v5 still have $0 totals — fill from stored turn.completed events.
    this.backfillUsage();
  }

  /** Fill zeroed lifetime totals from event history (Claude costs are session-cumulative). */
  private backfillUsage() {
    const ids = this.db
      .prepare(
        "SELECT id FROM threads WHERE COALESCE(cost_usd, 0) = 0 AND COALESCE(tokens, 0) = 0",
      )
      .all() as { id: string }[];
    for (const { id } of ids) {
      const rows = this.db
        .prepare(
          "SELECT payload FROM events WHERE thread_id = ? AND type = 'turn.completed' ORDER BY seq",
        )
        .all(id) as { payload: string }[];
      if (!rows.length) continue;
      let totalCost = 0;
      let totalTok = 0;
      let sessionCost = 0;
      let sessionTok = 0;
      for (const row of rows) {
        const body = JSON.parse(row.payload) as { costUsd?: number; tokens?: number };
        const c = body.costUsd ?? 0;
        const tok = body.tokens ?? 0;
        // A drop means a new session started (cumulative counter reset).
        if (c + tok > 0 && c < sessionCost - 1e-9) {
          totalCost += sessionCost;
          totalTok += sessionTok;
          sessionCost = c;
          sessionTok = tok;
        } else {
          sessionCost = Math.max(sessionCost, c);
          sessionTok = Math.max(sessionTok, tok);
        }
      }
      totalCost += sessionCost;
      totalTok += sessionTok;
      if (!(totalCost > 0 || totalTok > 0)) continue;
      this.db
        .prepare(
          `UPDATE threads SET
            cost_usd = ?, tokens = ?,
            usage_session_id = session_id,
            usage_session_cost = ?, usage_session_tokens = ?
          WHERE id = ?`,
        )
        .run(totalCost, totalTok, sessionCost, sessionTok, id);
    }
  }

  close() {
    this.db.close();
  }

  // ----- projects -----

  listProjects(): Project[] {
    return this.db
      .prepare("SELECT id, name, path, created_at AS createdAt FROM projects ORDER BY created_at")
      .all() as Project[];
  }

  findProjectByPath(path: string): Project | undefined {
    return this.db
      .prepare("SELECT id, name, path, created_at AS createdAt FROM projects WHERE path = ?")
      .get(path) as Project | undefined;
  }

  getProject(id: string): Project | undefined {
    return this.db
      .prepare("SELECT id, name, path, created_at AS createdAt FROM projects WHERE id = ?")
      .get(id) as Project | undefined;
  }

  addProject(name: string, path: string): Project {
    const p: Project = { id: randomUUID(), name, path, createdAt: Date.now() };
    this.db
      .prepare("INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)")
      .run(p.id, p.name, p.path, p.createdAt);
    return p;
  }

  removeProject(id: string) {
    this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
  }

  // ----- threads -----

  listThreads(): Thread[] {
    return (
      this.db.prepare("SELECT * FROM threads ORDER BY updated_at DESC").all() as ThreadRow[]
    ).map(toThread);
  }

  getThread(id: string): Thread | undefined {
    const row = this.db.prepare("SELECT * FROM threads WHERE id = ?").get(id) as
      | ThreadRow
      | undefined;
    return row ? toThread(row) : undefined;
  }

  createThread(
    projectId: string,
    provider: ProviderId = "claude",
    model: string | null = null,
  ): Thread {
    const now = Date.now();
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO threads (id, project_id, title, provider, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(id, projectId, DEFAULT_TITLE, provider, model, now, now);
    return this.getThread(id) as Thread;
  }

  updateThread(
    id: string,
    patch: Partial<
      Pick<Thread, "title" | "sessionId" | "mode" | "status" | "model" | "provider" | "archivedAt">
    >,
    /** Moves the thread to the top of the list. Off for edits that aren't activity (rename, archive). */
    touch = true,
  ): Thread {
    const cols: Record<string, string> = {
      archivedAt: "archived_at",
      title: "title",
      provider: "provider",
      model: "model",
      sessionId: "session_id",
      mode: "mode",
      status: "status",
    };
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [k, v] of Object.entries(patch)) {
      sets.push(`${cols[k]} = ?`);
      values.push(v);
    }
    if (touch) {
      sets.push("updated_at = ?");
      values.push(Date.now());
    }
    if (!sets.length) return this.getThread(id) as Thread;
    values.push(id);
    this.db
      .prepare(`UPDATE threads SET ${sets.join(", ")} WHERE id = ?`)
      .run(...(values as (string | number | null)[]));
    return this.getThread(id) as Thread;
  }

  setWorktree(id: string, wt: Thread["worktree"]): Thread {
    this.db
      .prepare(
        "UPDATE threads SET worktree_path = ?, worktree_branch = ?, worktree_base = ?, updated_at = ? WHERE id = ?",
      )
      .run(wt?.path ?? null, wt?.branch ?? null, wt?.baseBranch ?? null, Date.now(), id);
    return this.getThread(id) as Thread;
  }

  deleteThread(id: string) {
    this.db.prepare("DELETE FROM threads WHERE id = ?").run(id);
  }

  // ----- events -----

  /** Atomically assigns the next seq for the thread and stores the event. */
  appendEvent(threadId: string, body: EventBody): ThreadEvent {
    const createdAt = Date.now();
    return this.tx(() => {
      const { last_seq } = this.db
        .prepare(
          "UPDATE threads SET last_seq = last_seq + 1, updated_at = ? WHERE id = ? RETURNING last_seq",
        )
        .get(createdAt, threadId) as { last_seq: number };
      this.db
        .prepare(
          "INSERT INTO events (thread_id, seq, type, payload, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(threadId, last_seq, body.type, JSON.stringify(body), createdAt);
      if (body.type === "turn.completed") this.applyUsage(threadId, body.costUsd, body.tokens);
      return { ...body, seq: last_seq, threadId, createdAt } as ThreadEvent;
    });
  }

  /**
   * Agents like Claude report session-cumulative cost/tokens. We store the last
   * values per session and only add the delta to the lifetime totals.
   */
  private applyUsage(threadId: string, costUsd?: number, tokens?: number) {
    const cost = costUsd ?? 0;
    const tok = tokens ?? 0;
    if (!(cost > 0 || tok > 0)) return;
    const row = this.db
      .prepare(
        "SELECT session_id, usage_session_id, usage_session_cost, usage_session_tokens FROM threads WHERE id = ?",
      )
      .get(threadId) as
      | {
          session_id: string | null;
          usage_session_id: string | null;
          usage_session_cost: number | null;
          usage_session_tokens: number | null;
        }
      | undefined;
    if (!row) return;
    const sameSession = row.session_id != null && row.session_id === row.usage_session_id;
    const dCost = sameSession ? Math.max(0, cost - (row.usage_session_cost ?? 0)) : cost;
    const dTok = sameSession ? Math.max(0, tok - (row.usage_session_tokens ?? 0)) : tok;
    this.db
      .prepare(
        `UPDATE threads SET
          cost_usd = COALESCE(cost_usd, 0) + ?,
          tokens = COALESCE(tokens, 0) + ?,
          usage_session_id = ?,
          usage_session_cost = ?,
          usage_session_tokens = ?
        WHERE id = ?`,
      )
      .run(dCost, dTok, row.session_id, cost, tok, threadId);
  }

  eventsAfter(threadId: string, afterSeq: number): ThreadEvent[] {
    const rows = this.db
      .prepare(
        "SELECT seq, payload, created_at FROM events WHERE thread_id = ? AND seq > ? ORDER BY seq",
      )
      .all(threadId, afterSeq) as { seq: number; payload: string; created_at: number }[];
    return rows.map((r) => ({
      ...JSON.parse(r.payload),
      seq: r.seq,
      threadId,
      createdAt: r.created_at,
    }));
  }

  /**
   * Threads whose messages contain `query` (case-insensitive for ASCII), newest match first,
   * with a short snippet around the first match in each thread.
   */
  searchMessages(query: string, limit = 50): { threadId: string; seq: number; snippet: string }[] {
    const q = query.trim();
    if (!q) return [];
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = this.db
      .prepare(
        `SELECT thread_id AS threadId, seq, json_extract(payload, '$.text') AS text FROM events
         WHERE type IN ('user.message', 'assistant.text')
         AND json_extract(payload, '$.text') LIKE ? ESCAPE '\\'
         ORDER BY created_at DESC, seq DESC LIMIT 2000`,
      )
      .all(like) as { threadId: string; seq: number; text: string }[];
    const out: { threadId: string; seq: number; snippet: string }[] = [];
    const seen = new Set<string>();
    const needle = q.toLowerCase();
    for (const r of rows) {
      if (seen.has(r.threadId)) continue;
      seen.add(r.threadId);
      out.push({ threadId: r.threadId, seq: r.seq, snippet: snippet(r.text, needle) });
      if (out.length >= limit) break;
    }
    return out;
  }

  /** approval.requested events that never got an approval.resolved. */
  unresolvedApprovals(threadId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT json_extract(payload, '$.approvalId') AS id FROM events
         WHERE thread_id = ? AND type = 'approval.requested'
         AND json_extract(payload, '$.approvalId') NOT IN (
           SELECT json_extract(payload, '$.approvalId') FROM events
           WHERE thread_id = ? AND type = 'approval.resolved')`,
      )
      .all(threadId, threadId) as { id: string }[];
    return rows.map((r) => r.id);
  }
}

/** About 90 characters of `text` around the first occurrence of `needle`, on one line. */
export function snippet(text: string, needle: string, width = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const at = Math.max(0, flat.toLowerCase().indexOf(needle));
  const start = Math.max(0, Math.min(at - 30, flat.length - width));
  const end = Math.min(flat.length, start + width);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}
