import { z } from "zod";

// ---------- Wave 2 mid-thread handoff + subagents ----------

/**
 * A child thread spawned from a parent (handoff / subagent).
 * `provider` is a ProviderId string; kept loose here to avoid circular imports with index.ts.
 */
export const SubagentDescriptor = z.object({
  threadId: z.string().min(1).max(128),
  parentThreadId: z.string().min(1).max(128),
  provider: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  status: z.enum(["idle", "running"]),
  createdAt: z.number(),
});
export type SubagentDescriptor = z.infer<typeof SubagentDescriptor>;

/** Result of `thread.handoff` — creates a real sibling/child thread on `toProvider`. */
export const ThreadHandoffResult = z.object({
  /** New thread id (same project as the source). */
  threadId: z.string().min(1).max(128),
  fromThreadId: z.string().min(1).max(128),
  toProvider: z.string().min(1).max(64),
  /** Seed summary that was written into the new thread, if any. */
  summary: z.string().nullable().optional(),
  implemented: z.literal(true),
});
export type ThreadHandoffResult = z.infer<typeof ThreadHandoffResult>;

/** Result of `subagents.list` — children of a thread via `parent_thread_id`. */
export const SubagentsListResult = z.object({
  subagents: z.array(SubagentDescriptor),
  implemented: z.literal(true),
});
export type SubagentsListResult = z.infer<typeof SubagentsListResult>;
