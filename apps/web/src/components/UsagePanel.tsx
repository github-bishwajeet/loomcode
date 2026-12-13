import type { ProviderId, UsageRange, UsageSummary } from "@rigcode/contracts";
import { ChartColumn, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { displayName } from "../lib/providers";
import { showToast, useRig } from "../store";
import { formatModelLabel } from "./ThreadControls";
import { ProviderIcon } from "./ProviderIcon";

type Metric = "cost" | "tokens";

const RANGES: { id: UsageRange; label: string }[] = [
  { id: "24h", label: "24h" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "90d", label: "90d" },
];

function formatCost(n: number): string {
  if (n <= 0) return "$0";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  if (n < 1) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}

function formatTokens(n: number): string {
  if (n < 1000) return n.toLocaleString();
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

function dayLabel(day: string, range: UsageRange): string {
  const [, m, d] = day.split("-").map(Number);
  if (range === "24h") return `${m}/${d}`;
  return `${m}/${d}`;
}

/** Global cost/token usage across Rig threads — T3-style Cost / Tokens + ranges. */
export function UsagePanel() {
  const providers = useRig((s) => s.providers);
  const [range, setRange] = useState<UsageRange>("30d");
  const [metric, setMetric] = useState<Metric>("cost");
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (r: UsageRange) => {
    setLoading(true);
    try {
      const s = await request<UsageSummary>({ type: "usage.summary", range: r });
      setSummary(s);
    } catch (err) {
      showToast((err as Error).message);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load(range);
  }, [range, load]);

  // Keyboard: C / T metric, ⌘⇧1–4 ranges (T3-style).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      if (k === "c" && !e.metaKey && !e.ctrlKey && !e.altKey) setMetric("cost");
      else if (k === "t" && !e.metaKey && !e.ctrlKey && !e.altKey) setMetric("tokens");
      else if ((e.metaKey || e.ctrlKey) && e.shiftKey) {
        const map: Record<string, UsageRange> = {
          "!": "24h",
          "@": "7d",
          "#": "30d",
          $: "90d",
          "1": "24h",
          "2": "7d",
          "3": "30d",
          "4": "90d",
        };
        const next = map[e.key];
        if (next) {
          e.preventDefault();
          setRange(next);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const total = summary
    ? metric === "cost"
      ? formatCost(summary.costUsd)
      : formatTokens(summary.tokens)
    : "—";
  const maxDay = summary
    ? Math.max(
        1,
        ...summary.days.map((d) => (metric === "cost" ? d.costUsd : d.tokens)),
      )
    : 1;

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-2xl px-6 py-10">
        <div className="mb-8 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight">Usage</h1>
            <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-muted-foreground">
              Estimated cost and tokens from turns in Rig. Not your subscription bill.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void load(range)}
            disabled={loading}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            {loading ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
            Refresh
          </Button>
        </div>

        <div className="mb-6 flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
            {(
              [
                ["cost", "Cost"],
                ["tokens", "Tokens"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMetric(id)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  metric === id
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRange(r.id)}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-xs font-medium tabular-nums transition-colors",
                  range === r.id
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-8">
          <p className="text-3xl font-semibold tracking-tight tabular-nums">{total}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {summary
              ? `${summary.turns.toLocaleString()} turn${summary.turns === 1 ? "" : "s"} in this range`
              : loading
                ? "Loading…"
                : "No data yet"}
          </p>
        </div>

        {summary && summary.days.length > 0 && (
          <div className="mb-10">
            <div className="flex h-28 items-end gap-1">
              {summary.days.map((d) => {
                const v = metric === "cost" ? d.costUsd : d.tokens;
                const h = Math.max(2, Math.round((v / maxDay) * 100));
                return (
                  <div
                    key={d.day}
                    className="group/bar relative flex min-w-0 flex-1 flex-col items-center justify-end"
                    title={`${d.day}: ${metric === "cost" ? formatCost(d.costUsd) : formatTokens(d.tokens)}`}
                  >
                    <div
                      className="w-full max-w-6 rounded-sm bg-foreground/80 transition-colors group-hover/bar:bg-foreground"
                      style={{ height: `${h}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex justify-between text-2xs text-muted-foreground tabular-nums">
              <span>{dayLabel(summary.days[0]!.day, range)}</span>
              <span>{dayLabel(summary.days[summary.days.length - 1]!.day, range)}</span>
            </div>
          </div>
        )}

        {!loading && summary && summary.turns === 0 && (
          <div className="mb-10 flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
            <ChartColumn className="size-5 text-muted-foreground/60" />
            <p className="text-sm text-muted-foreground">No usage in this range yet.</p>
            <p className="max-w-xs text-xs text-muted-foreground/70">
              Run a turn with an agent that reports cost or tokens — Claude and Codex usually do.
            </p>
          </div>
        )}

        {summary && summary.providers.length > 0 && (
          <section>
            <h2 className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Breakdown
            </h2>
            <ul className="divide-y overflow-hidden rounded-xl border bg-card/60">
              {summary.providers.map((p) => {
                const share =
                  metric === "cost"
                    ? summary.costUsd > 0
                      ? p.costUsd / summary.costUsd
                      : 0
                    : summary.tokens > 0
                      ? p.tokens / summary.tokens
                      : 0;
                const name = displayName(
                  providers.find((x) => x.id === p.provider),
                  p.provider,
                );
                return (
                  <li key={p.provider} className="px-4 py-3.5">
                    <div className="flex items-center gap-3">
                      <ProviderIcon id={p.provider as ProviderId} size={16} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[13px] font-medium">{name}</span>
                          <span className="shrink-0 text-[13px] tabular-nums">
                            {metric === "cost" ? formatCost(p.costUsd) : formatTokens(p.tokens)}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-foreground/70"
                            style={{ width: `${Math.max(2, Math.round(share * 100))}%` }}
                          />
                        </div>
                      </div>
                    </div>
                    {p.models.length > 0 && (
                      <ul className="mt-2.5 space-y-1.5 border-l border-border/60 pl-3 ml-[22px]">
                        {p.models.map((m) => (
                          <li
                            key={m.model ?? "default"}
                            className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground"
                          >
                            <span className="truncate">
                              {m.model ? formatModelLabel(m.model) : "Default model"}
                            </span>
                            <span className="shrink-0 tabular-nums">
                              {metric === "cost"
                                ? formatCost(m.costUsd)
                                : formatTokens(m.tokens)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
