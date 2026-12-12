import type { Thread, ThreadEvent } from "@loomcode/contracts";
import { ArrowUp, Check, Loader2, ShieldAlert, ShieldCheck, Square, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { loadThread, request, run } from "../lib/connection";
import { showToast, useLoom } from "../store";
import { Markdown } from "./Markdown";
import { ToolCall, ToolPreview } from "./ToolCall";

const EMPTY: ThreadEvent[] = [];
type Results = Map<string, { isError: boolean; content: string }>;
type Resolved = Map<string, "allow" | "deny">;

export function ThreadView({ thread }: { thread: Thread }) {
  const events = useLoom((s) => s.events[thread.id] ?? EMPTY);
  const streaming = useLoom((s) => s.streaming[thread.id] ?? "");
  const project = useLoom((s) => s.projects[thread.projectId]);
  const running = thread.status === "running";

  useEffect(() => {
    void loadThread(thread.id);
  }, [thread.id]);

  // Index tool results and approval decisions so each card can find its partner.
  const { results, resolved } = useMemo(() => {
    const results: Results = new Map();
    const resolved: Resolved = new Map();
    for (const e of events) {
      if (e.type === "tool.result") results.set(e.toolUseId, e);
      if (e.type === "approval.resolved") resolved.set(e.approvalId, e.decision);
    }
    return { results, resolved };
  }, [events]);

  // Stick to the bottom while new output arrives, unless the user scrolled up.
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  });

  const cwd = project?.path ?? "";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="titlebar flex items-center gap-3 border-b border-neutral-800 px-5 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-neutral-100">{thread.title}</div>
          <div className="truncate font-mono text-xs text-neutral-500">{cwd}</div>
        </div>
        <ModeToggle thread={thread} />
      </header>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex-1 overflow-y-auto"
      >
        <div className="mx-auto max-w-3xl space-y-3 px-5 py-6">
          {events.length === 0 && !running && (
            <p className="pt-16 text-center text-neutral-500">
              Ask Claude to do something in {project?.name}.
            </p>
          )}
          {events.map((e) => (
            <EventItem
              key={e.seq}
              event={e}
              cwd={cwd}
              results={results}
              resolved={resolved}
              running={running}
              threadId={thread.id}
            />
          ))}
          {streaming && (
            <div className="text-neutral-200">
              <Markdown text={streaming} />
            </div>
          )}
          {running && !streaming && (
            <div className="flex items-center gap-2 text-sm text-neutral-500">
              <Loader2 size={14} className="animate-spin" /> Working…
            </div>
          )}
        </div>
      </div>

      <Composer thread={thread} />
    </div>
  );
}

function formatDone(durationMs?: number, costUsd?: number) {
  let s = "Done";
  if (durationMs) s += ` · ${(durationMs / 1000).toFixed(1)}s`;
  if (costUsd) s += ` · $${costUsd.toFixed(3)}`;
  return s;
}

function EventItem(props: {
  event: ThreadEvent;
  cwd: string;
  results: Results;
  resolved: Resolved;
  running: boolean;
  threadId: string;
}) {
  const { event: e, cwd, results, resolved, running, threadId } = props;
  switch (e.type) {
    case "user.message":
      return (
        <div className="flex justify-end">
          <div className="max-w-[85%] rounded-2xl bg-neutral-800 px-4 py-2 whitespace-pre-wrap text-neutral-100">
            {e.text}
          </div>
        </div>
      );
    case "assistant.text":
      return (
        <div className="text-neutral-200">
          <Markdown text={e.text} />
        </div>
      );
    case "tool.call":
      return (
        <ToolCall
          name={e.name}
          input={(e.input ?? {}) as Record<string, unknown>}
          result={results.get(e.toolUseId)}
          cwd={cwd}
        />
      );
    case "approval.requested": {
      const decision = resolved.get(e.approvalId);
      if (decision)
        return (
          <div className="text-xs text-neutral-500">
            {decision === "allow" ? "✓ Allowed" : "✕ Denied"} {e.toolName}
          </div>
        );
      if (!running) return null;
      return <ApprovalCard event={e} threadId={threadId} />;
    }
    case "turn.completed":
      if (e.outcome === "success")
        return (
          <div className="text-xs text-neutral-600">{formatDone(e.durationMs, e.costUsd)}</div>
        );
      if (e.outcome === "error")
        return (
          <div className="rounded-md border border-red-900 bg-red-950/50 px-3 py-2 text-sm whitespace-pre-wrap text-red-200">
            Error: {e.message ?? "unknown error"}
          </div>
        );
      return <div className="text-sm text-neutral-500">{e.message ?? "Stopped."}</div>;
    default:
      return null;
  }
}

function ApprovalCard({
  event,
  threadId,
}: {
  event: Extract<ThreadEvent, { type: "approval.requested" }>;
  threadId: string;
}) {
  const respond = (decision: "allow" | "deny") =>
    run({ type: "approval.respond", threadId, approvalId: event.approvalId, decision });
  return (
    <div className="space-y-2 rounded-md border border-amber-800/70 bg-amber-950/30 p-3">
      <div className="flex items-center gap-2 text-sm text-amber-200">
        <ShieldAlert size={15} /> Claude wants to use{" "}
        <span className="font-semibold">{event.toolName}</span>
      </div>
      <ToolPreview name={event.toolName} input={(event.input ?? {}) as Record<string, unknown>} />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => respond("allow")}
          className="flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-sm font-medium text-white hover:bg-emerald-500"
        >
          <Check size={14} /> Allow
        </button>
        <button
          type="button"
          onClick={() => respond("deny")}
          className="flex items-center gap-1 rounded-md bg-neutral-700 px-3 py-1 text-sm text-neutral-100 hover:bg-neutral-600"
        >
          <X size={14} /> Deny
        </button>
      </div>
    </div>
  );
}

function ModeToggle({ thread }: { thread: Thread }) {
  const auto = thread.mode === "auto";
  return (
    <button
      type="button"
      title={
        auto
          ? "Claude runs edits and commands without asking"
          : "Claude asks before editing files or running commands"
      }
      onClick={() =>
        run({ type: "thread.setMode", threadId: thread.id, mode: auto ? "ask" : "auto" })
      }
      className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${auto ? "border-amber-700 text-amber-300" : "border-neutral-700 text-neutral-300"}`}
    >
      {auto ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
      {auto ? "Auto-approve" : "Ask first"}
    </button>
  );
}

function Composer({ thread }: { thread: Thread }) {
  const [text, setText] = useState("");
  const connected = useLoom((s) => s.status === "connected");
  const running = thread.status === "running";
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => input.current?.focus(), []);

  const send = async () => {
    const value = text.trim();
    if (!value || running || !connected) return;
    setText("");
    try {
      await request({ type: "turn.send", threadId: thread.id, text: value });
    } catch (err) {
      setText(value); // give the text back so nothing is lost
      showToast((err as Error).message);
    }
  };

  return (
    <div className="border-t border-neutral-800 px-5 py-3">
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border border-neutral-700 bg-neutral-900 p-2 focus-within:border-neutral-500">
        <textarea
          ref={input}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={
            running ? "Claude is working…" : "Ask Claude to build, fix, or explain something"
          }
          className="field-sizing-content max-h-60 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-neutral-600"
        />
        {running ? (
          <button
            type="button"
            title="Stop"
            onClick={() => run({ type: "turn.interrupt", threadId: thread.id })}
            className="rounded-lg bg-neutral-200 p-2 text-neutral-900 hover:bg-white"
          >
            <Square size={14} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            title="Send (Enter)"
            disabled={!text.trim() || !connected}
            onClick={() => void send()}
            className="rounded-lg bg-neutral-100 p-2 text-neutral-900 disabled:opacity-30"
          >
            <ArrowUp size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
