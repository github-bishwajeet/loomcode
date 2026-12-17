import type { NewsItem, NewsResult, PlatformIncident, PlatformStatus } from "@rigcode/contracts";
import { ChevronRight, ExternalLink, MessageSquare, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { set as setRig, useRig } from "../store";

// ---------- Shared feed, polled while Rig is open ----------

const POLL_MS = 10 * 60_000;
const SEEN_KEY = "rig.news.alerted";

let news: NewsResult | null = null;
let loading = false;
let failed: string | null = null;
const subs = new Set<() => void>();
const emit = () => {
  for (const f of subs) f();
};

async function refresh(force = false) {
  if (loading) return;
  loading = true;
  emit();
  try {
    news = await request<NewsResult>({ type: "news.get", refresh: force });
    failed = null;
    alertNew(news);
  } catch (e) {
    failed = (e as Error).message;
  } finally {
    loading = false;
    emit();
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
function startPolling() {
  if (timer) return;
  void refresh();
  timer = setInterval(() => void refresh(), POLL_MS);
}

let snap: { news: NewsResult | null; loading: boolean; failed: string | null } = {
  news,
  loading,
  failed,
};
function subscribe(f: () => void) {
  subs.add(f);
  return () => subs.delete(f);
}
function getSnapshot() {
  if (snap.news !== news || snap.loading !== loading || snap.failed !== failed)
    snap = { news, loading, failed };
  return snap;
}

function useNews() {
  const connected = useRig((s) => s.status === "connected");
  useEffect(() => {
    if (connected) startPolling();
  }, [connected]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

const DAY = 24 * 3600_000;
const SERIOUS = new Set<PlatformIncident["impact"]>(["major", "critical"]);

/** A major outage that's still going and was updated in the last day. */
const alarming = (i: PlatformIncident) => SERIOUS.has(i.impact) && Date.now() - i.updatedAt < DAY;

/** Major outages that are still going and were updated in the last day. */
export function seriousIncidents(r: NewsResult | null) {
  const out: { platform: PlatformStatus; incident: PlatformIncident }[] = [];
  for (const p of r?.platforms ?? [])
    for (const i of p.active)
      if (SERIOUS.has(i.impact) && Date.now() - i.updatedAt < DAY)
        out.push({ platform: p, incident: i });
  return out;
}

/** A toast for each major outage Rig hasn't told the user about yet. */
function alertNew(r: NewsResult) {
  let seen: string[] = [];
  try {
    seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[];
  } catch {}
  const fresh = seriousIncidents(r).filter(({ incident }) => !seen.includes(incident.id));
  for (const { platform, incident } of fresh.slice(0, 3))
    toast.warning(`${platform.name}: ${incident.title}`, {
      description: `${cap(incident.status)} · ${incident.impact} outage`,
      duration: 15_000,
      action: { label: "View", onClick: () => setRig({ view: "news" }) },
    });
  if (!fresh.length) return;
  try {
    localStorage.setItem(
      SEEN_KEY,
      JSON.stringify([...seen, ...fresh.map((f) => f.incident.id)].slice(-200)),
    );
  } catch {}
}

/** Red dot by News in the sidebar while a major outage is going on. */
export function NewsAlertDot({ className, withTip }: { className?: string; withTip?: boolean }) {
  const { news: r } = useNews();
  const serious = seriousIncidents(r);
  if (!serious.length) return null;
  const dot = <span className={cn("size-1.5 rounded-full bg-red-500", className)} />;
  if (!withTip) return dot;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{dot}</TooltipTrigger>
      <TooltipContent side="right">
        {serious.map((s) => s.platform.name).join(", ")} having a major outage
      </TooltipContent>
    </Tooltip>
  );
}

// ---------- Page ----------

const cap = (s: string) => (s ? s[0]?.toUpperCase() + s.slice(1) : s);

function ago(t: number) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function domain(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const IMPACT: Record<PlatformIncident["impact"], { dot: string; label: string; text: string }> = {
  none: { dot: "bg-emerald-500", label: "Notice", text: "text-muted-foreground" },
  maintenance: { dot: "bg-sky-500", label: "Maintenance", text: "text-sky-500" },
  minor: { dot: "bg-amber-400", label: "Minor", text: "text-amber-500" },
  major: { dot: "bg-orange-500", label: "Major", text: "text-orange-500" },
  critical: { dot: "bg-red-500", label: "Critical", text: "text-red-500" },
};

const GROUPS: { id: PlatformStatus["group"]; label: string }[] = [
  { id: "ai", label: "AI" },
  { id: "code", label: "Code" },
  { id: "cloud", label: "Cloud" },
  { id: "work", label: "Work" },
];

/** Tech headlines and the status of the platforms developers rely on. */
export function NewsPanel() {
  const { news: r, loading: busy, failed: error } = useNews();
  const [source, setSource] = useState<string>("all");
  const [, tick] = useState(0);

  // Keep "x min ago" fresh.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  const items = useMemo(
    () => (r?.items ?? []).filter((i) => source === "all" || i.source === source),
    [r, source],
  );
  // Fresh major outages first; ones nobody has updated for a week go last.
  const weight = (x: PlatformIncident) =>
    alarming(x) ? 2 : Date.now() - x.updatedAt < 7 * DAY ? 1 : 0;
  const active = (r?.platforms ?? [])
    .flatMap((p) => p.active.map((i) => ({ p, i })))
    .sort((a, b) => weight(b.i) - weight(a.i) || b.i.updatedAt - a.i.updatedAt);
  const recent = (r?.platforms ?? [])
    .flatMap((p) => p.recent.map((i) => ({ p, i })))
    .sort((a, b) => (b.i.resolvedAt ?? b.i.updatedAt) - (a.i.resolvedAt ?? a.i.updatedAt));
  const names = new Map(r?.sources.map((s) => [s.id, s.name]) ?? []);

  return (
    <div className="rig-scroll flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold">News</h1>
          <span className="text-xs text-muted-foreground">{r ? `Updated ${ago(r.at)}` : null}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto"
            aria-label="Refresh"
            disabled={busy}
            onClick={() => void refresh(true)}
          >
            <RefreshCw className={cn(busy && "animate-spin")} />
          </Button>
        </div>
        <p className="mt-1 mb-6 text-[13px] text-muted-foreground">
          Fresh tech news, and which platforms are having trouble right now. Rig checks every 10
          minutes and tells you when a major outage starts.
        </p>

        {!r ? (
          error ? (
            <p className="text-[13px] text-destructive">{error}</p>
          ) : (
            <div className="flex justify-center py-10">
              <Spinner className="size-4" />
            </div>
          )
        ) : (
          <>
            <section className="mb-8">
              <h2 className="mb-2.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                Platform status
              </h2>
              {active.length > 0 ? (
                <ul className="mb-3 space-y-2">
                  {active.map(({ p, i }) => (
                    <IncidentRow key={`${p.id}:${i.id}`} platform={p} incident={i} />
                  ))}
                </ul>
              ) : (
                <p className="mb-3 rounded-xl border bg-card/60 px-4 py-3 text-[13px] text-muted-foreground">
                  Everything Rig watches is up.
                </p>
              )}
              <div className="grid gap-x-6 gap-y-3 rounded-xl border bg-card/60 px-4 py-3 sm:grid-cols-2">
                {GROUPS.map((g) => (
                  <div key={g.id}>
                    <div className="mb-1 text-2xs font-medium text-muted-foreground uppercase">
                      {g.label}
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      {r.platforms
                        .filter((p) => p.group === g.id)
                        .map((p) => (
                          <PlatformChip key={p.id} p={p} />
                        ))}
                    </div>
                  </div>
                ))}
              </div>
              {recent.length > 0 && (
                <details className="group mt-3">
                  <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                    <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
                    Resolved in the last two days ({recent.length})
                  </summary>
                  <ul className="mt-2 space-y-1.5">
                    {recent.map(({ p, i }) => (
                      <li key={`${p.id}:${i.id}`} className="flex items-baseline gap-2 text-xs">
                        <span className="shrink-0 font-medium">{p.name}</span>
                        <a
                          href={i.url}
                          target="_blank"
                          rel="noreferrer"
                          className="min-w-0 truncate text-muted-foreground hover:text-foreground hover:underline"
                        >
                          {i.title}
                        </a>
                        <span className="ml-auto shrink-0 text-2xs text-muted-foreground">
                          {ago(i.resolvedAt ?? i.updatedAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>

            <section>
              <div className="mb-2.5 flex flex-wrap items-center gap-2">
                <h2 className="mr-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Tech news
                </h2>
                {[{ id: "all", name: "All", ok: true }, ...r.sources].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSource(s.id)}
                    title={s.ok ? undefined : "Couldn't load this one"}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                      source === s.id
                        ? "border-foreground/20 bg-foreground/8 text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                      !s.ok && "line-through opacity-60",
                    )}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
              {items.length === 0 ? (
                <p className="py-6 text-[13px] text-muted-foreground">Nothing from this source.</p>
              ) : (
                <ul className="divide-y overflow-hidden rounded-xl border bg-card/60">
                  {items.slice(0, 80).map((i) => (
                    <NewsRow key={i.id} item={i} source={names.get(i.source) ?? i.source} />
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function IncidentRow({
  platform,
  incident,
}: {
  platform: PlatformStatus;
  incident: PlatformIncident;
}) {
  const look = IMPACT[incident.impact];
  return (
    <li
      className={cn(
        "rounded-xl border bg-card/60 px-4 py-3",
        alarming(incident) && "border-red-500/30 bg-red-500/5",
      )}
    >
      <div className="flex items-center gap-2">
        {alarming(incident) ? (
          <TriangleAlert className="size-3.5 shrink-0 text-red-500" />
        ) : (
          <span className={cn("size-2 shrink-0 rounded-full", look.dot)} />
        )}
        <span className="text-[13px] font-medium">{platform.name}</span>
        <span className={cn("text-2xs font-medium", look.text)}>{look.label}</span>
        <span className="text-2xs text-muted-foreground">
          {cap(incident.status)} · updated {ago(incident.updatedAt)}
        </span>
        <a
          href={incident.url}
          target="_blank"
          rel="noreferrer"
          aria-label="Open the status page"
          className="ml-auto shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
        >
          <ExternalLink className="size-3.5" />
        </a>
      </div>
      <a
        href={incident.url}
        target="_blank"
        rel="noreferrer"
        className="mt-1 block text-[13px] leading-snug hover:underline"
      >
        {incident.title}
      </a>
      {incident.update && (
        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{incident.update}</p>
      )}
    </li>
  );
}

function PlatformChip({ p }: { p: PlatformStatus }) {
  const look = IMPACT[p.impact];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <a
          href={p.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-[13px] text-foreground/85 hover:text-foreground"
        >
          <span
            className={cn(
              "size-1.5 rounded-full",
              p.error ? "bg-muted-foreground/40" : p.active.length ? look.dot : "bg-emerald-500",
            )}
          />
          {p.name}
        </a>
      </TooltipTrigger>
      <TooltipContent>{p.error ? "Couldn't check its status page" : p.summary}</TooltipContent>
    </Tooltip>
  );
}

function NewsRow({ item, source }: { item: NewsItem; source: string }) {
  const site = domain(item.url);
  return (
    <li className="px-4 py-2.5">
      <a
        href={item.url}
        target="_blank"
        rel="noreferrer"
        className="text-[13px] leading-snug font-medium hover:underline"
      >
        {item.title}
      </a>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-2xs text-muted-foreground">
        <span>{source}</span>
        {/* Aggregators link out; the site feeds are their own site. */}
        {item.discussion && site && <span>{site}</span>}
        {item.points != null && <span>{item.points} points</span>}
        {item.discussion && (
          <a
            href={item.discussion}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 hover:text-foreground hover:underline"
          >
            <MessageSquare className="size-3" />
            {item.comments ?? 0}
          </a>
        )}
        <span>{ago(item.at)}</span>
      </div>
    </li>
  );
}
