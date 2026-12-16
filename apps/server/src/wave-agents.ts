import type {
  ProviderId,
  SubagentDescriptor,
  SubagentsListResult,
  Thread,
  ThreadHandoffResult,
} from "@rigcode/contracts";
import type { Store } from "./store.js";
import { DEFAULT_TITLE } from "./store.js";

export type HandoffSeed = {
  /** Info notice describing the handoff. */
  notice: { level: "info"; text: string };
  /** Optional user message seeded from `summary`. */
  summaryMessage?: { text: string };
  /** Title to apply when the new thread still has the default title. */
  title: string;
};

/** Build seed events / title for a handoff target thread. Exported for tests. */
export function buildHandoffSeed(opts: {
  from: Thread;
  toProvider: ProviderId;
  summary?: string;
}): HandoffSeed {
  const fromLabel = opts.from.title === DEFAULT_TITLE ? opts.from.provider : opts.from.title;
  const summary = opts.summary?.trim() || null;
  const noticeText = summary
    ? `Handed off from ${opts.from.provider} (“${fromLabel}”) with a context summary.`
    : `Handed off from ${opts.from.provider} (“${fromLabel}”). Continue here on ${opts.toProvider}.`;
  const titleBase =
    opts.from.title !== DEFAULT_TITLE
      ? opts.from.title
      : summary
        ? summary.split("\n")[0]!.slice(0, 60)
        : `Handoff → ${opts.toProvider}`;
  const title = titleBase.slice(0, 200) || DEFAULT_TITLE;
  return {
    notice: { level: "info", text: noticeText },
    ...(summary ? { summaryMessage: { text: summary } } : {}),
    title,
  };
}

/** Map a child thread to a SubagentDescriptor. */
export function toSubagentDescriptor(child: Thread): SubagentDescriptor {
  if (!child.parentThreadId) {
    throw new Error(`Thread ${child.id} has no parent`);
  }
  return {
    threadId: child.id,
    parentThreadId: child.parentThreadId,
    provider: child.provider,
    title: child.title,
    status: child.status,
    createdAt: child.createdAt,
  };
}

/** List child threads of `threadId` as subagent descriptors. */
export function listSubagents(store: Store, threadId: string): SubagentsListResult {
  const children = store.listChildThreads(threadId);
  return {
    subagents: children.map(toSubagentDescriptor),
    implemented: true,
  };
}

/** Shape returned after the orchestrator creates + seeds the handoff thread. */
export function handoffResult(opts: {
  newThreadId: string;
  fromThreadId: string;
  toProvider: ProviderId;
  summary: string | null;
}): ThreadHandoffResult {
  return {
    threadId: opts.newThreadId,
    fromThreadId: opts.fromThreadId,
    toProvider: opts.toProvider,
    summary: opts.summary,
    implemented: true,
  };
}
