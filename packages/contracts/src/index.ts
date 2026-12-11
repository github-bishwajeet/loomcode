import { z } from "zod";

// ---------- Entities ----------

export const ApprovalMode = z.enum(["ask", "auto"]);
export type ApprovalMode = z.infer<typeof ApprovalMode>;

export const ThreadStatus = z.enum(["idle", "running"]);
export type ThreadStatus = z.infer<typeof ThreadStatus>;

export const Project = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  createdAt: z.number(),
});
export type Project = z.infer<typeof Project>;

export const Thread = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  provider: z.literal("claude"),
  sessionId: z.string().nullable(),
  mode: ApprovalMode,
  status: ThreadStatus,
  lastSeq: z.number(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Thread = z.infer<typeof Thread>;

// ---------- Persisted thread events (append-only, ordered by seq) ----------

export const EventBody = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user.message"), text: z.string() }),
  z.object({ type: z.literal("turn.started") }),
  z.object({ type: z.literal("session.init"), sessionId: z.string(), model: z.string() }),
  z.object({ type: z.literal("assistant.text"), text: z.string() }),
  z.object({
    type: z.literal("tool.call"),
    toolUseId: z.string(),
    name: z.string(),
    input: z.unknown(),
  }),
  z.object({
    type: z.literal("tool.result"),
    toolUseId: z.string(),
    isError: z.boolean(),
    content: z.string(),
  }),
  z.object({
    type: z.literal("approval.requested"),
    approvalId: z.string(),
    toolName: z.string(),
    input: z.unknown(),
  }),
  z.object({
    type: z.literal("approval.resolved"),
    approvalId: z.string(),
    decision: z.enum(["allow", "deny"]),
  }),
  z.object({
    type: z.literal("turn.completed"),
    outcome: z.enum(["success", "error", "interrupted"]),
    message: z.string().optional(),
    costUsd: z.number().optional(),
    durationMs: z.number().optional(),
  }),
]);
export type EventBody = z.infer<typeof EventBody>;

export type ThreadEvent = EventBody & { seq: number; threadId: string; createdAt: number };

// ---------- Client -> Server commands ----------

export const Command = z.discriminatedUnion("type", [
  z.object({ type: z.literal("project.add"), path: z.string().min(1) }),
  z.object({ type: z.literal("project.remove"), projectId: z.string() }),
  z.object({ type: z.literal("thread.create"), projectId: z.string() }),
  z.object({ type: z.literal("thread.delete"), threadId: z.string() }),
  z.object({ type: z.literal("thread.rename"), threadId: z.string(), title: z.string().min(1) }),
  z.object({ type: z.literal("thread.setMode"), threadId: z.string(), mode: ApprovalMode }),
  z.object({ type: z.literal("thread.history"), threadId: z.string(), afterSeq: z.number() }),
  z.object({ type: z.literal("turn.send"), threadId: z.string(), text: z.string().min(1) }),
  z.object({ type: z.literal("turn.interrupt"), threadId: z.string() }),
  z.object({
    type: z.literal("approval.respond"),
    threadId: z.string(),
    approvalId: z.string(),
    decision: z.enum(["allow", "deny"]),
  }),
]);
export type Command = z.infer<typeof Command>;

export const ClientMessage = z.object({ id: z.string(), command: Command });
export type ClientMessage = z.infer<typeof ClientMessage>;

// ---------- Server -> Client messages ----------

export type ServerMessage =
  | { type: "snapshot"; projects: Project[]; threads: Thread[]; server: ServerInfo }
  | { type: "project.upserted"; project: Project }
  | { type: "project.removed"; projectId: string }
  | { type: "thread.upserted"; thread: Thread }
  | { type: "thread.removed"; threadId: string }
  | { type: "event"; event: ThreadEvent }
  | { type: "delta"; threadId: string; text: string }
  | { type: "ack"; id: string; ok: true; result?: unknown }
  | { type: "ack"; id: string; ok: false; error: string };

export type ServerInfo = { version: string; pid: number; dataDir: string; warnings: string[] };

/** Response of GET /__loom/server — tells the web UI where the WebSocket lives. */
export type ServerLocation = { wsUrl: string };
