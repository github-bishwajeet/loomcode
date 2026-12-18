/**
 * The token saver's switch in the thread header, and a warning when the conversation has grown
 * so large that every message re-reads a lot of it.
 */
import type { Thread, ThreadEvent } from "@rigcode/contracts";
import { Leaf, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { run } from "../lib/connection";
import { selectThread, showToast } from "../store";
import { Hint } from "./ThreadControls";

export function SaveTokensToggle({ thread, compact }: { thread: Thread; compact?: boolean }) {
  const on = thread.saveTokens;
  const started = thread.lastSeq > 0;
  const tip = on
    ? "Token saver is on. The agent reads only what it needs and keeps replies short. It uses the same model and thinks just as hard."
    : "Turn on to have the agent read only what it needs and keep replies short, without changing the model or how hard it thinks.";
  return (
    <Hint
      text={
        started ? `${tip} Switching mid-thread makes the agent re-read the conversation once.` : tip
      }
    >
      <Button
        variant="ghost"
        size="xs"
        aria-pressed={on}
        aria-label="Save tokens"
        onClick={() => void run({ type: "thread.setSaveTokens", threadId: thread.id, on: !on })}
        className={cn(
          "shrink-0 gap-1 rounded-full px-2 text-2xs",
          on
            ? "bg-emerald-500/12 text-emerald-400 hover:bg-emerald-500/18 hover:text-emerald-300"
            : "text-muted-foreground",
        )}
      >
        <Leaf className="size-3.5" />
        {!compact && "Save tokens"}
      </Button>
    </Hint>
  );
}

/** Above this share of the model's limit, offer to start fresh from a summary. */
const WARN_AT = 0.6;
const DISMISS_KEY = "rig.contextWatchDismissed";

const k = (n: number) => `${Math.round(n / 1000)}k`;

function dismissed(threadId: string, size: number) {
  try {
    const all = JSON.parse(localStorage.getItem(DISMISS_KEY) ?? "{}") as Record<string, number>;
    // Ask again once it has grown another quarter.
    return (all[threadId] ?? 0) * 1.25 > size;
  } catch {
    return false;
  }
}

function dismiss(threadId: string, size: number) {
  try {
    const all = JSON.parse(localStorage.getItem(DISMISS_KEY) ?? "{}") as Record<string, number>;
    all[threadId] = size;
    localStorage.setItem(DISMISS_KEY, JSON.stringify(all));
  } catch {}
}

export function ContextWatch({
  thread,
  events,
  running,
}: {
  thread: Thread;
  events: ThreadEvent[];
  running: boolean;
}) {
  const [, rerender] = useState(0);
  const [busy, setBusy] = useState(false);
  let last: Extract<ThreadEvent, { type: "turn.completed" }> | undefined;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type === "turn.completed" && e.contextTokens) {
      last = e;
      break;
    }
  }
  const size = last?.contextTokens ?? 0;
  const limit = last?.contextWindow ?? 0;
  if (running && !busy) return null;
  if (!size || !limit || size / limit < WARN_AT || dismissed(thread.id, size)) return null;

  const start = async () => {
    setBusy(true);
    try {
      const fresh = await run<Thread>({ type: "thread.freshStart", threadId: thread.id });
      if (fresh) {
        selectThread(fresh.id);
        showToast(
          "Started fresh from a summary. Your next message goes to the new thread.",
          "info",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto mb-2 flex w-full max-w-[46rem] items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/8 px-3 py-2 text-xs">
      <Leaf className="mt-0.5 size-3.5 shrink-0 text-amber-400" />
      <p className="min-w-0 flex-1 text-muted-foreground">
        <span className="font-medium text-foreground">
          This conversation is {k(size)} tokens, {Math.round((size / limit) * 100)}% of the limit.
        </span>{" "}
        Every message re-reads all of it. Starting fresh from a short summary costs much less per
        message.
      </p>
      <Button size="xs" variant="outline" disabled={busy} onClick={() => void start()}>
        {busy ? "Summarizing…" : "Start fresh"}
      </Button>
      <button
        type="button"
        aria-label="Not now"
        title="Not now"
        onClick={() => {
          dismiss(thread.id, size);
          rerender((n) => n + 1);
        }}
        className="rounded-md p-0.5 text-muted-foreground hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
