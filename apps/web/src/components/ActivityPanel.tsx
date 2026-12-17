import type { ActivityApp, ActivitySuggestion, SystemStats } from "@rigcode/contracts";
import { AlertTriangle, Info, Lock, Pause, Play, X, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { showToast } from "../store";
import { confirmAction } from "./confirm";
import { formatBytes } from "./LocalModelsPanel";

const POLL_MS = 2000;
const HISTORY = 60;

type Sort = "memory" | "cpu";

/** Live CPU, memory and disk, the busiest apps, and suggestions with a guarded Quit. */
export function ActivityPanel() {
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [history, setHistory] = useState<{ cpu: number; mem: number }[]>([]);
  const [paused, setPaused] = useState(false);
  const [sort, setSort] = useState<Sort>("memory");
  const [showAll, setShowAll] = useState(false);
  /** App path → when Rig asked it to quit, to offer Force quit if it's still there. */
  const [quitAt, setQuitAt] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const s = await request<SystemStats>({ type: "system.stats" });
      setStats(s);
      setHistory((h) =>
        [
          ...h,
          {
            cpu: s.cpu.percent,
            mem: s.memory.totalBytes ? (s.memory.usedBytes / s.memory.totalBytes) * 100 : 0,
          },
        ].slice(-HISTORY),
      );
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    void load();
    if (paused) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [load, paused]);

  const quit = async (name: string, path: string, pids: number[], force: boolean) => {
    const ok = await confirmAction({
      title: force ? `Force quit ${name}?` : `Quit ${name}?`,
      description: force
        ? "It closes at once. Anything unsaved in it is lost."
        : "It's asked to quit normally, so it can offer to save your work.",
      confirmLabel: force ? "Force quit" : "Quit",
      destructive: true,
    });
    if (!ok) return;
    setBusy(path);
    try {
      const r = await request<{ quit: string[]; skipped: string[] }>({
        type: "system.quit",
        pids,
        force,
      });
      if (r.skipped.length) showToast(`Rig can't quit ${r.skipped.join(", ")}`);
      else if (r.quit.length) showToast(`Asked ${name} to quit`, "info");
      if (!force) setQuitAt((q) => ({ ...q, [path]: Date.now() }));
      setTimeout(() => void load(), 1500);
    } catch (err) {
      showToast((err as Error).message);
    }
    setBusy(null);
  };

  const runSuggestion = async (s: ActivitySuggestion) => {
    const a = s.action;
    if (!a) return;
    if (a.kind === "quit") {
      const app = stats?.apps.find((x) => x.pids.some((p) => a.pids.includes(p)));
      return quit(a.name, app?.path ?? a.name, a.pids, false);
    }
    setBusy(s.id);
    try {
      await request({ type: "local.unload", model: a.model });
      showToast(`Unloaded ${a.model}`, "info");
      void load();
    } catch (err) {
      showToast((err as Error).message);
    }
    setBusy(null);
  };

  if (!stats)
    return (
      <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">
        <span className="flex items-center gap-2">
          <Spinner /> Reading this computer…
        </span>
      </div>
    );

  const { cpu, memory, disk } = stats;
  const memPct = memory.totalBytes ? (memory.usedBytes / memory.totalBytes) * 100 : 0;
  const diskPct = disk.totalBytes
    ? ((disk.totalBytes - disk.freeBytes) / disk.totalBytes) * 100
    : 0;
  const apps = [...stats.apps].sort((a, b) =>
    sort === "cpu" ? b.cpu - a.cpu : b.memoryBytes - a.memoryBytes,
  );
  const visible = showAll ? apps : apps.slice(0, 15);
  const now = Date.now();

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-2xl px-6 py-10">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight">Activity</h1>
            <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-muted-foreground">
              What's using this computer right now. Rig only quits your own apps, never system
              processes or itself.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setPaused((p) => !p)}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
            {paused ? "Resume" : "Pause"}
          </Button>
        </div>

        <div className="mb-6 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Meter
            label="CPU"
            value={`${Math.round(cpu.percent)}%`}
            sub={`${cpu.cores} cores${cpu.load[0] !== undefined && stats.platform !== "win32" ? ` · load ${cpu.load[0]}` : ""}`}
            pct={cpu.percent}
            spark={history.map((h) => h.cpu)}
          />
          <Meter
            label="Memory"
            value={formatBytes(memory.usedBytes)}
            sub={`of ${formatBytes(memory.totalBytes)}${memory.swapUsedBytes > 256 * 1024 ** 2 ? ` · ${formatBytes(memory.swapUsedBytes)} swap` : ""}`}
            pct={memPct}
            spark={history.map((h) => h.mem)}
          />
          <Meter
            label="Disk"
            value={`${formatBytes(disk.freeBytes)} free`}
            sub={`of ${formatBytes(disk.totalBytes)}`}
            pct={diskPct}
          />
        </div>

        {stats.suggestions.length > 0 ? (
          <div className="mb-6 space-y-2">
            {stats.suggestions.map((s) => (
              <div
                key={s.id}
                className={cn(
                  "flex items-start gap-3 rounded-xl border px-4 py-3",
                  s.level === "warning" ? "border-amber-500/30 bg-amber-500/5" : "bg-card/60",
                )}
              >
                {s.level === "warning" ? (
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
                ) : (
                  <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium">{s.title}</div>
                  <p className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">
                    {s.detail}
                  </p>
                </div>
                {s.action && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy === s.id}
                    onClick={() => void runSuggestion(s)}
                    className="shrink-0"
                  >
                    {busy === s.id ? <Spinner className="size-3.5" /> : <Zap />}
                    {s.action.label}
                  </Button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="mb-6 rounded-xl border bg-card/40 px-4 py-3 text-[13px] text-muted-foreground">
            Everything looks healthy. Suggestions appear here when memory gets tight or an app keeps
            the CPU busy.
          </div>
        )}

        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-muted-foreground">Apps and processes</h2>
          <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
            {(
              [
                ["memory", "Memory"],
                ["cpu", "CPU"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSort(id)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  sort === id
                    ? "bg-secondary text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-hidden rounded-xl border">
          {visible.map((a) => (
            <AppRow
              key={`${a.path}:${a.pids[0]}`}
              app={a}
              busy={busy === a.path}
              stuck={(quitAt[a.path] ?? 0) > 0 && now - (quitAt[a.path] ?? 0) > 5000}
              onQuit={(force) => void quit(a.name, a.path, a.pids, force)}
            />
          ))}
        </div>
        {apps.length > 15 && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 text-muted-foreground"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? "Show fewer" : `Show all ${apps.length}`}
          </Button>
        )}
        <p className="mt-4 text-xs text-muted-foreground">
          Memory is each app's resident size, summed over its helper processes. CPU is a share of
          one core, so busy apps can pass 100%.
        </p>
      </div>
    </div>
  );
}

function Meter({
  label,
  value,
  sub,
  pct,
  spark,
}: {
  label: string;
  value: string;
  sub: string;
  pct: number;
  spark?: number[];
}) {
  const hot = pct >= 85;
  return (
    <div className="relative overflow-hidden rounded-xl border bg-card/60 px-3 py-2.5">
      {spark && spark.length > 1 && <Sparkline values={spark} hot={hot} />}
      <div className="relative">
        <div className="text-[12px] text-muted-foreground">{label}</div>
        <div className="mt-0.5 text-[15px] font-semibold tabular-nums">{value}</div>
        <div className="text-[11px] text-muted-foreground">{sub}</div>
        <Progress
          value={Math.min(100, pct)}
          className={cn("mt-2 h-1", hot && "[&>[data-slot=progress-indicator]]:bg-amber-500")}
        />
      </div>
    </div>
  );
}

function Sparkline({ values, hot }: { values: number[]; hot: boolean }) {
  const w = 100;
  const h = 40;
  const step = w / (HISTORY - 1);
  const offset = HISTORY - values.length;
  const pts = values
    .map(
      (v, i) =>
        `${((offset + i) * step).toFixed(1)},${(h - (Math.min(100, v) / 100) * h).toFixed(1)}`,
    )
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 h-3/5 w-full opacity-25",
        hot ? "text-amber-500" : "text-primary",
      )}
      aria-hidden
    >
      <polyline
        points={pts}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function AppRow({
  app: a,
  busy,
  stuck,
  onQuit,
}: {
  app: ActivityApp;
  busy: boolean;
  stuck: boolean;
  onQuit: (force: boolean) => void;
}) {
  return (
    <div className="group flex items-center gap-3 border-b px-3 py-2 last:border-b-0 hover:bg-muted/40">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="truncate text-[13px]">{a.name}</span>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-md break-all font-mono text-[11px]">
              {a.path}
            </TooltipContent>
          </Tooltip>
          {a.processes > 1 && (
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {a.processes} processes
            </span>
          )}
        </div>
      </div>
      <span
        className={cn(
          "w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground",
          a.cpu >= 90 && "text-amber-600 dark:text-amber-400",
        )}
      >
        {a.cpu.toFixed(a.cpu < 10 ? 1 : 0)}%
      </span>
      <span className="w-16 shrink-0 text-right text-xs tabular-nums">
        {formatBytes(a.memoryBytes)}
      </span>
      <div className="flex w-24 shrink-0 justify-end">
        {a.protected ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Lock className="size-3.5 text-muted-foreground/50" />
            </TooltipTrigger>
            <TooltipContent side="left">System process or Rig. Rig won't quit it.</TooltipContent>
          </Tooltip>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => onQuit(stuck)}
            className={cn(
              "h-6 px-2 text-xs text-muted-foreground hover:text-destructive",
              !stuck &&
                "opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100",
              stuck && "text-destructive",
            )}
          >
            {busy ? <Spinner className="size-3" /> : <X className="size-3" />}
            {stuck ? "Force quit" : "Quit"}
          </Button>
        )}
      </div>
    </div>
  );
}
