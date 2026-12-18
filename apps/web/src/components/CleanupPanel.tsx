import type { CleanupGroup, CleanupItem, CleanupResult, CleanupScan } from "@rigcode/contracts";
import { AlertTriangle, BrushCleaning, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { showToast } from "../store";
import { confirmAction } from "./confirm";
import { formatBytes } from "./LocalModelsPanel";

const GROUPS: { id: CleanupGroup; title: string; hint: string }[] = [
  {
    id: "rig",
    title: "Finished worktrees",
    hint: "Folders Rig made for threads you archived or deleted. Branches stay.",
  },
  {
    id: "projects",
    title: "Your projects",
    hint: "Dependencies and build output Git ignores. Selected for projects idle two weeks or more.",
  },
  { id: "caches", title: "Developer caches", hint: "Downloads tools keep and fetch again." },
  { id: "models", title: "Local models", hint: "Models you downloaded in Local models." },
  { id: "trash", title: "Trash", hint: "" },
];

/** The last scan, so coming back to the view doesn't measure everything again. */
let cached: CleanupScan | null = null;

const ago = (at: number) => {
  const m = Math.round((Date.now() - at) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

const days = (at: number) => {
  const d = Math.floor((Date.now() - at) / 86_400_000);
  return d <= 0 ? "Used today" : d === 1 ? "Used yesterday" : `Used ${d} days ago`;
};

/** Finds space that can be freed (old worktrees, build output, caches) and removes what's picked. */
export function CleanupPanel() {
  const [scan, setScan] = useState<CleanupScan | null>(cached);
  const [scanning, setScanning] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => defaults(cached));

  const load = useCallback(async () => {
    setScanning(true);
    try {
      const s = await request<CleanupScan>({ type: "cleanup.scan" });
      cached = s;
      setScan(s);
      setPicked(defaults(s));
    } catch (err) {
      showToast((err as Error).message);
    }
    setScanning(false);
  }, []);

  useEffect(() => {
    if (!cached || Date.now() - cached.at > 10 * 60_000) void load();
  }, [load]);

  const items = scan?.items ?? [];
  const total = items.filter((i) => !i.blocked).reduce((n, i) => n + i.bytes, 0);
  const chosen = items.filter((i) => picked.has(i.id) && !i.blocked);
  const chosenBytes = chosen.reduce((n, i) => n + i.bytes, 0);
  const groups = useMemo(
    () =>
      GROUPS.map((g) => ({ ...g, items: items.filter((i) => i.group === g.id) })).filter(
        (g) => g.items.length > 0,
      ),
    [items],
  );

  const toggle = (id: string, on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const remove = async () => {
    if (!chosen.length) return;
    const risky = chosen.filter((i) => !i.safe);
    const ok = await confirmAction({
      title: `Remove ${formatBytes(chosenBytes)}?`,
      description: [
        `${chosen.length} item${chosen.length === 1 ? "" : "s"} will be deleted for good, not moved to the Trash.`,
        risky.length
          ? `Check these first: ${risky
              .map((i) => i.title)
              .slice(0, 4)
              .join(", ")}${risky.length > 4 ? " and more" : ""}.`
          : "Everything selected is rebuilt or downloaded again when it's needed.",
        "Close installs and builds that are running first.",
      ].join(" "),
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    setRemoving(true);
    try {
      const r = await request<CleanupResult>({
        type: "cleanup.run",
        ids: chosen.map((i) => i.id),
      });
      cached = r.scan;
      setScan(r.scan);
      setPicked(defaults(r.scan));
      if (r.failed.length)
        showToast(
          `Freed ${formatBytes(r.freedBytes)}. ${r.failed.length} couldn't be removed: ${r.failed[0]?.error ?? ""}`,
        );
      else showToast(`Freed ${formatBytes(r.freedBytes)}`, "info");
    } catch (err) {
      showToast((err as Error).message);
    }
    setRemoving(false);
  };

  const disk = scan?.disk;
  const usedPct = disk?.totalBytes
    ? ((disk.totalBytes - disk.freeBytes) / disk.totalBytes) * 100
    : 0;

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-10">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight">Clean up</h1>
            <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-muted-foreground">
              Space you can free without losing work. Nothing is removed until you pick it and
              confirm.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={scanning || removing}
            onClick={() => void load()}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            {scanning ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
            {scanning ? "Scanning" : "Scan again"}
          </Button>
        </div>

        {!scan ? (
          <div className="flex items-center gap-2 rounded-xl border bg-card/40 px-4 py-6 text-[13px] text-muted-foreground">
            <Spinner /> Measuring worktrees, projects and caches. Big folders take a minute.
          </div>
        ) : (
          <>
            <div className="mb-6 rounded-xl border bg-card/60 px-4 py-3.5">
              <div className="flex items-baseline justify-between gap-3">
                <div className="text-[13px] text-muted-foreground">
                  <span className="text-[15px] font-semibold text-foreground">
                    {formatBytes(total)}
                  </span>{" "}
                  can be freed
                </div>
                {disk && disk.totalBytes > 0 && (
                  <div className="text-xs text-muted-foreground">
                    {formatBytes(disk.freeBytes)} free of {formatBytes(disk.totalBytes)}
                  </div>
                )}
              </div>
              {disk && disk.totalBytes > 0 && <Progress value={usedPct} className="mt-2.5 h-1.5" />}
              <div className="mt-3 flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  {chosen.length
                    ? `${chosen.length} selected, ${formatBytes(chosenBytes)}`
                    : "Nothing selected"}
                  {" · "}scanned {ago(scan.at)}
                </span>
                <Button
                  size="sm"
                  disabled={!chosen.length || removing || scanning}
                  onClick={() => void remove()}
                >
                  {removing ? <Spinner className="size-3.5" /> : <BrushCleaning />}
                  {removing ? "Removing" : `Remove ${formatBytes(chosenBytes)}`}
                </Button>
              </div>
            </div>

            {groups.length === 0 && (
              <div className="rounded-xl border bg-card/40 px-4 py-3 text-[13px] text-muted-foreground">
                Nothing worth removing right now. Rig checks finished worktrees, your projects'
                build output and common developer caches.
              </div>
            )}

            {groups.map((g) => {
              const open = g.items.filter((i) => !i.blocked);
              const all = open.length > 0 && open.every((i) => picked.has(i.id));
              const size = g.items.reduce((n, i) => n + i.bytes, 0);
              return (
                <section key={g.id} className="mb-6">
                  <div className="mb-2 flex items-center gap-2.5 px-1">
                    <Checkbox
                      checked={all}
                      disabled={!open.length}
                      onCheckedChange={(v) => {
                        for (const i of open) toggle(i.id, v === true);
                      }}
                      aria-label={`Select all ${g.title}`}
                    />
                    <h2 className="text-[13px] font-medium">{g.title}</h2>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatBytes(size)}
                    </span>
                  </div>
                  {g.hint && <p className="mb-2 px-1 text-xs text-muted-foreground">{g.hint}</p>}
                  <div className="overflow-hidden rounded-xl border">
                    {g.items.map((i) => (
                      <Row
                        key={i.id}
                        item={i}
                        checked={picked.has(i.id)}
                        onChange={(v) => toggle(i.id, v)}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}

function defaults(scan: CleanupScan | null): Set<string> {
  return new Set((scan?.items ?? []).filter((i) => i.safe && !i.blocked).map((i) => i.id));
}

function Row({
  item,
  checked,
  onChange,
}: {
  item: CleanupItem;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = `cleanup-${item.id}`;
  return (
    <label
      htmlFor={id}
      title={item.paths.join("\n")}
      className={cn(
        "flex cursor-pointer items-start gap-3 border-b px-4 py-3 last:border-b-0 hover:bg-accent/40",
        item.blocked && "cursor-default opacity-60 hover:bg-transparent",
      )}
    >
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked && !item.blocked}
        disabled={!!item.blocked}
        onCheckedChange={(v) => onChange(v === true)}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <span className="truncate text-[13px] font-medium">{item.title}</span>
          <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">
            {formatBytes(item.bytes)}
          </span>
        </div>
        <p className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">{item.detail}</p>
        {(item.blocked || !item.safe || item.lastUsedAt) && (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
            {item.blocked ? (
              <span className="flex items-center gap-1 text-amber-500">
                <AlertTriangle className="size-3" /> {item.blocked}
              </span>
            ) : (
              !item.safe && <span className="text-amber-500/90">Check before removing</span>
            )}
            {item.lastUsedAt && (
              <span className="text-muted-foreground/80">{days(item.lastUsedAt)}</span>
            )}
          </div>
        )}
      </div>
    </label>
  );
}
