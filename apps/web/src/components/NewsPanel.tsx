import type { NewsItem, NewsResult, PlatformIncident, PlatformStatus } from "@rigcode/contracts";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MessageSquare,
  RefreshCw,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { set as setRig, useRig } from "../store";

// ---------- Shared feed, polled while Rig is open ----------

const POLL_MS = 10 * 60_000;
const SEEN_KEY = "rig.news.alerted";
const WATCH_KEY = "rig.news.platforms";
const TAB_KEY = "rig.news.tab";

let news: NewsResult | null = null;
let loading = false;
let failed: string | null = null;
/** Platform ids the user watches; null until they pick (the popular ones). */
let watched: string[] | null = (() => {
  try {
    const v = localStorage.getItem(WATCH_KEY);
    return v ? (JSON.parse(v) as string[]) : null;
  } catch {
    return null;
  }
})();
const subs = new Set<() => void>();
const emit = () => {
  for (const f of subs) f();
};

async function refresh(force = false) {
  if (loading && !force) return;
  loading = true;
  emit();
  try {
    news = await request<NewsResult>({
      type: "news.get",
      refresh: force,
      ...(watched ? { platforms: watched } : {}),
    });
    failed = null;
    alertNew(news);
  } catch (e) {
    failed = (e as Error).message;
  } finally {
    loading = false;
    emit();
  }
}

function setWatched(ids: string[]) {
  watched = ids;
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify(ids));
  } catch {}
  emit();
  void refresh();
}

let timer: ReturnType<typeof setInterval> | null = null;
function startPolling() {
  if (timer) return;
  void refresh();
  timer = setInterval(() => void refresh(), POLL_MS);
}

type Snap = {
  news: NewsResult | null;
  loading: boolean;
  failed: string | null;
  watched: string[] | null;
};
let snap: Snap = { news, loading, failed, watched };
function subscribe(f: () => void) {
  subs.add(f);
  return () => subs.delete(f);
}
function getSnapshot() {
  if (
    snap.news !== news ||
    snap.loading !== loading ||
    snap.failed !== failed ||
    snap.watched !== watched
  )
    snap = { news, loading, failed, watched };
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

/** Major outages on watched platforms that are still going and were updated in the last day. */
export function seriousIncidents(r: NewsResult | null) {
  const out: { platform: PlatformStatus; incident: PlatformIncident }[] = [];
  for (const p of r?.platforms ?? [])
    for (const i of p.active) if (alarming(i)) out.push({ platform: p, incident: i });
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

/** Red dot by News in the sidebar while a watched platform has a major outage. */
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
        {[...new Set(serious.map((s) => s.platform.name))].join(", ")} having a major outage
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
const RANK: Record<PlatformIncident["impact"], number> = {
  none: 0,
  maintenance: 1,
  minor: 2,
  major: 3,
  critical: 4,
};

const GROUPS: { id: PlatformStatus["group"]; label: string }[] = [
  { id: "ai", label: "AI" },
  { id: "dev", label: "Code and tools" },
  { id: "cloud", label: "Cloud and hosting" },
  { id: "data", label: "Databases" },
  { id: "comms", label: "Messaging" },
  { id: "work", label: "Work" },
  { id: "commerce", label: "Payments and shops" },
];

const PAGE = 20;

/** Tech headlines and the status of the platforms the user picked, each on its own tab. */
export function NewsPanel() {
  const { news: r, loading: busy, failed: error } = useNews();
  const [tab, setTab] = useState(() => {
    try {
      return localStorage.getItem(TAB_KEY) ?? "status";
    } catch {
      return "status";
    }
  });
  const [, tick] = useState(0);

  // Keep "x min ago" fresh.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  const issues = (r?.platforms ?? []).filter((p) => p.active.length > 0).length;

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
        <p className="mt-1 mb-5 text-[13px] text-muted-foreground">
          Which platforms are having trouble right now, and fresh tech news. Rig checks every 10
          minutes and tells you when a platform you watch has a major outage.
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
          <Tabs
            value={tab}
            onValueChange={(v) => {
              setTab(v);
              try {
                localStorage.setItem(TAB_KEY, v);
              } catch {}
            }}
          >
            <TabsList>
              <TabsTrigger value="status" className="gap-1.5">
                Platform status
                {issues > 0 && (
                  <span className="rounded-full bg-amber-500/15 px-1.5 text-2xs text-amber-600 tabular-nums dark:text-amber-400">
                    {issues}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="news">Tech news</TabsTrigger>
            </TabsList>
            <TabsContent value="status" className="mt-4">
              <StatusTab r={r} />
            </TabsContent>
            <TabsContent value="news" className="mt-4">
              <NewsTab r={r} />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </div>
  );
}

// ---------- Platform status ----------

function StatusTab({ r }: { r: NewsResult }) {
  const { watched: picked, loading: busy } = useSyncExternalStore(subscribe, getSnapshot);
  const ids = picked ?? r.defaults ?? r.platforms.map((p) => p.id);
  const shown = r.platforms.filter((p) => ids.includes(p.id));
  const weight = (x: PlatformIncident) =>
    alarming(x) ? 2 : Date.now() - x.updatedAt < 7 * DAY ? 1 : 0;
  const active = shown
    .flatMap((p) => p.active.map((i) => ({ p, i })))
    .sort((a, b) => weight(b.i) - weight(a.i) || b.i.updatedAt - a.i.updatedAt);
  const recent = shown
    .flatMap((p) => p.recent.map((i) => ({ p, i })))
    .sort((a, b) => (b.i.resolvedAt ?? b.i.updatedAt) - (a.i.resolvedAt ?? a.i.updatedAt));
  const sorted = [...shown].sort(
    (a, b) =>
      Number(b.active.length > 0) - Number(a.active.length > 0) ||
      RANK[b.impact] - RANK[a.impact] ||
      a.name.localeCompare(b.name),
  );

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-muted-foreground">
          Watching {ids.length} platform{ids.length === 1 ? "" : "s"}
        </span>
        {busy && <Spinner className="size-3.5" />}
        <PlatformPicker r={r} ids={ids} />
      </div>

      {shown.length === 0 ? (
        <p className="rounded-xl border bg-card/60 px-4 py-6 text-center text-[13px] text-muted-foreground">
          Pick the platforms you rely on to see their status here.
        </p>
      ) : (
        <>
          {active.length > 0 ? (
            <ul className="mb-4 space-y-2">
              {active.map(({ p, i }) => (
                <IncidentRow key={`${p.id}:${i.id}`} platform={p} incident={i} />
              ))}
            </ul>
          ) : (
            <p className="mb-4 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-3 text-[13px]">
              Everything you watch is up.
            </p>
          )}

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sorted.map((p) => (
              <PlatformCard key={p.id} p={p} />
            ))}
          </div>

          {recent.length > 0 && (
            <details className="group mt-4">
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
        </>
      )}
    </>
  );
}

/** Pick any number of platforms from the catalog, grouped, with search. */
function PlatformPicker({ r, ids }: { r: NewsResult; ids: string[] }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Set<string>>(new Set(ids));
  const catalog = r.catalog ?? [];
  useEffect(() => {
    if (open) setDraft(new Set(ids));
  }, [open, ids]);
  const toggle = (id: string) =>
    setDraft((d) => {
      const next = new Set(d);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const apply = () => {
    setOpen(false);
    const next = catalog.filter((c) => draft.has(c.id)).map((c) => c.id);
    if (next.join() !== ids.join()) setWatched(next);
  };
  return (
    <Popover open={open} onOpenChange={(o) => (o ? setOpen(true) : apply())}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="ml-auto">
          <SlidersHorizontal /> Choose platforms
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <Command>
          <CommandInput placeholder={`Search ${catalog.length} platforms`} />
          <div className="flex items-center gap-2 border-b px-3 py-1.5 text-2xs text-muted-foreground">
            <span>{draft.size} picked</span>
            <button
              type="button"
              className="ml-auto hover:text-foreground"
              onClick={() => setDraft(new Set(r.defaults ?? []))}
            >
              Popular
            </button>
            <button
              type="button"
              className="hover:text-foreground"
              onClick={() => setDraft(new Set(catalog.map((c) => c.id)))}
            >
              All
            </button>
            <button
              type="button"
              className="hover:text-foreground"
              onClick={() => setDraft(new Set())}
            >
              None
            </button>
          </div>
          <CommandList className="max-h-80">
            <CommandEmpty>No platform matches.</CommandEmpty>
            {GROUPS.map((g) => {
              const items = catalog.filter((c) => c.group === g.id);
              if (!items.length) return null;
              return (
                <CommandGroup key={g.id} heading={g.label}>
                  {items.map((c) => (
                    <CommandItem
                      key={c.id}
                      value={`${c.name} ${g.label}`}
                      onSelect={() => toggle(c.id)}
                      className="gap-2"
                    >
                      <span
                        className={cn(
                          "flex size-4 items-center justify-center rounded border",
                          draft.has(c.id) && "border-primary bg-primary text-primary-foreground",
                        )}
                      >
                        {draft.has(c.id) && <Check className="size-3" />}
                      </span>
                      {c.name}
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
          </CommandList>
          <div className="border-t p-2">
            <Button size="sm" className="w-full" onClick={apply}>
              Show {draft.size} platform{draft.size === 1 ? "" : "s"}
            </Button>
          </div>
        </Command>
      </PopoverContent>
    </Popover>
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
        <span className="truncate text-2xs text-muted-foreground">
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

function PlatformCard({ p }: { p: PlatformStatus }) {
  const look = IMPACT[p.impact];
  const trouble = p.active.length > 0 || p.impact !== "none";
  return (
    <a
      href={p.url}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "flex items-center gap-2.5 rounded-lg border bg-card/60 px-3 py-2 transition-colors hover:bg-muted/60",
        trouble && !p.error && "border-amber-500/30",
      )}
    >
      <span
        className={cn(
          "size-2 shrink-0 rounded-full",
          p.error ? "bg-muted-foreground/40" : trouble ? look.dot : "bg-emerald-500",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{p.name}</span>
        <span className="block truncate text-2xs text-muted-foreground">
          {p.error ? "Couldn't check its status page" : p.summary}
        </span>
      </span>
    </a>
  );
}

// ---------- Tech news ----------

function NewsTab({ r }: { r: NewsResult }) {
  const [source, setSource] = useState("all");
  const [page, setPage] = useState(0);
  const items = useMemo(
    () => r.items.filter((i) => source === "all" || i.source === source),
    [r, source],
  );
  const pages = Math.max(1, Math.ceil(items.length / PAGE));
  const at = Math.min(page, pages - 1);
  const names = new Map(r.sources.map((s) => [s.id, s.name]));

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {[{ id: "all", name: "All", ok: true }, ...r.sources].map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => {
              setSource(s.id);
              setPage(0);
            }}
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
        <>
          <ul className="divide-y overflow-hidden rounded-xl border bg-card/60">
            {items.slice(at * PAGE, at * PAGE + PAGE).map((i) => (
              <NewsRow key={i.id} item={i} source={names.get(i.source) ?? i.source} />
            ))}
          </ul>
          {pages > 1 && (
            <div className="mt-3 flex items-center justify-center gap-3 text-xs text-muted-foreground">
              <Button variant="ghost" size="sm" disabled={at === 0} onClick={() => setPage(at - 1)}>
                <ChevronLeft /> Newer
              </Button>
              <span className="tabular-nums">
                Page {at + 1} of {pages}
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={at >= pages - 1}
                onClick={() => setPage(at + 1)}
              >
                Older <ChevronRight />
              </Button>
            </div>
          )}
        </>
      )}
    </>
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
