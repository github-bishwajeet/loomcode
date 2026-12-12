import type { ThreadEvent } from "@rigcode/contracts";
import { Check, ChevronDown, Circle, ListTodo } from "lucide-react";
import { useMemo, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

type Plan = Extract<ThreadEvent, { type: "plan.updated" }>;

/** The latest plan from the current (or last) turn: anything older belongs to an earlier ask. */
function currentPlan(events: ThreadEvent[]): Plan | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type === "plan.updated") return e.steps.length ? e : null;
    if (e?.type === "user.message") return null;
  }
  return null;
}

/**
 * The agent's todo list, pinned above the composer: what's done, what it's on now, what's left.
 * Folds to one line once everything is done.
 */
export function PlanPanel({ events, running }: { events: ThreadEvent[]; running: boolean }) {
  const plan = useMemo(() => currentPlan(events), [events]);
  // The user's choice holds until the plan changes; then it opens again unless it's finished.
  const [choice, setChoice] = useState<{ seq: number; open: boolean } | null>(null);
  if (!plan) return null;
  const done = plan.steps.filter((s) => s.status === "completed").length;
  const all = done === plan.steps.length;
  const current = plan.steps.find((s) => s.status === "in_progress");
  const open = choice?.seq === plan.seq ? choice.open : !all;

  return (
    <div className="mx-auto mb-2 max-w-3xl overflow-hidden rounded-xl border bg-card/70 text-xs">
      <button
        type="button"
        onClick={() => setChoice({ seq: plan.seq, open: !open })}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-muted-foreground hover:text-foreground"
      >
        <ListTodo className="size-3.5 shrink-0" />
        <span className="shrink-0 font-medium text-foreground/90">Plan</span>
        <span className="shrink-0 tabular-nums">
          {done} of {plan.steps.length} done
        </span>
        {!open && current && <span className="truncate">· {current.text}</span>}
        <div className="ml-auto h-1 w-16 shrink-0 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-emerald-500 transition-[width] duration-500"
            style={{ width: `${(done / plan.steps.length) * 100}%` }}
          />
        </div>
        <ChevronDown
          className={cn("size-3.5 shrink-0 transition-transform", !open && "-rotate-90")}
        />
      </button>
      {open && (
        <ol className="max-h-48 space-y-1 overflow-y-auto border-t px-3 py-2">
          {plan.steps.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: steps have no ids and are replaced together
            <li key={i} className="flex items-start gap-2">
              <span className="mt-0.5 shrink-0">
                {s.status === "completed" ? (
                  <Check className="size-3.5 text-emerald-400" />
                ) : s.status === "in_progress" ? (
                  running ? (
                    <Spinner className="size-3.5 text-sky-400" />
                  ) : (
                    <Circle className="size-3.5 text-sky-400" />
                  )
                ) : (
                  <Circle className="size-3.5 text-muted-foreground/50" />
                )}
              </span>
              <span
                className={cn(
                  "leading-relaxed",
                  s.status === "completed" &&
                    "text-muted-foreground line-through decoration-muted-foreground/40",
                  s.status === "in_progress" && "font-medium text-foreground",
                  s.status === "pending" && "text-muted-foreground",
                )}
              >
                {s.text}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
