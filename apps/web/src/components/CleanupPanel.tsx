import type {
  CleanupFileKind,
  CleanupGroup,
  CleanupItem,
  CleanupResult,
  CleanupScan,
} from "@rigcode/contracts";
import { AlertTriangle, BrushCleaning, FolderOpen, RefreshCw, Trash2 } from "lucide-react";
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
  {
    id: "apps",
    title: "App caches",
    hint: "Caches, logs and downloaded updates apps rebuild. Apps that are open can't be cleaned until you quit them.",
  },
  {
    id: "installers",
    title: "Installers",
    hint: "Installers you downloaded. They go to the Trash; installed apps keep working.",
  },
  { id: "docker", title: "Docker", hint: "" },
  {
    id: "emulators",
    title: "Emulators and archives",
    hint: "Virtual devices and release builds. Never selected for you.",
  },
  {
    id: "agents",
    title: "Agent leftovers",
    hint: "Old versions and old sessions of coding agents.",
  },
  { id: "models", title: "Local models", hint: "Models you downloaded in Local models." },
  { id: "trash", title: "Trash", hint: "" },
];

const KINDS: { id: CleanupFileKind | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "video", label: "Videos" },
  { id: "image", label: "Images" },
  { id: "audio", label: "Audio" },
  { id: "archive", label: "Archives" },
  { id: "disk-image", label: "Disk images" },
  { id: "document", label: "Documents" },
  { id: "data", label: "Data" },
  { id: "other", label: "Other" },
];

type Tab = "space" | "files";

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

const modified = (at: number) =>
  `Changed ${new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;

/** Finds space that can be freed (old worktrees, build output, caches) and removes what's picked. */
export function CleanupPanel() {
  const [scan, setScan] = useState<CleanupScan | null>(cached);
  const [scanning, setScanning] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => defaults(cached));
  const [tab, setTab] = useState<Tab>("space");
  const [kind, setKind] = useState<CleanupFileKind | "all">("all");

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

  const all = scan?.items ?? [];
  const space = all.filter((i) => i.group !== "files");
  const files = all.filter((i) => i.group === "files");
  const shownFiles = kind === "all" ? files : files.filter((i) => i.kind === kind);
  const visible = tab === "space" ? space : shownFiles;
  const total = space.filter((i) => !i.blocked).reduce((n, i) => n + i.bytes, 0);
  const chosen = visible.filter((i) => picked.has(i.id) && !i.blocked);
  const chosenBytes = chosen.reduce((n, i) => n + i.bytes, 0);
  const groups = useMemo(
    () =>
      GROUPS.map((g) => ({ ...g, items: space.filter((i) => i.group === g.id) })).filter(
        (g) => g.items.length > 0,
      ),
    [space],
  );
  const kindCounts = useMemo(() => {
    const m = new Map<string, { n: number; bytes: number }>();
    for (const f of files)
      for (const k of ["all", f.kind ?? "other"]) {
        const c = m.get(k) ?? { n: 0, bytes: 0 };
        c.n++;
        c.bytes += f.bytes;
        m.set(k, c);
      }
    return m;
  }, [files]);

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
    const trashed = chosen.filter((i) => i.trash).length;
    const deleted = chosen.length - trashed;
    const ok = await confirmAction({
      title: `${deleted ? "Remove" : "Move to the Trash:"} ${formatBytes(chosenBytes)}?`,
      description: [
        deleted && trashed
          ? `${trashed} will go to the Trash. The other ${deleted} will be deleted for good.`
          : trashed
            ? `${trashed} item${trashed === 1 ? "" : "s"} will go to the Trash, so you can put them back.`
            : `${deleted} item${deleted === 1 ? "" : "s"} will be deleted for good, not moved to the Trash.`,
        tab === "files"
          ? "Empty the Trash afterwards to get the space back."
          : risky.length
            ? `Check these first: ${risky
                .map((i) => i.title)
                .slice(0, 4)
                .join(", ")}${risky.length > 4 ? " and more" : ""}.`
            : "Everything selected is rebuilt or downloaded again when it's needed.",
        tab === "space" ? "Close installs and builds that are running first." : "",
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: deleted ? "Remove" : "Move to Trash",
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
      const what = tab === "files" ? "Moved" : "Freed";
      if (r.failed.length)
        showToast(
          `${what} ${formatBytes(r.freedBytes)}. ${r.failed.length} couldn't be removed: ${r.failed[0]?.error ?? ""}`,
        );
      else
        showToast(
          tab === "files"
            ? `Moved ${formatBytes(r.freedBytes)} to the Trash`
            : `Freed ${formatBytes(r.freedBytes)}`,
          "info",
        );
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
              Space you can free without losing work, and the biggest files you have. Nothing is
              removed until you pick it and confirm.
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
            <Spinner /> Measuring worktrees, projects, caches, apps and big files. Big folders take
            a minute.
          </div>
        ) : (
          <>
            <div className="mb-4 rounded-xl border bg-card/60 px-4 py-3.5">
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
                  {removing ? (
                    <Spinner className="size-3.5" />
                  ) : tab === "files" ? (
                    <Trash2 />
                  ) : (
                    <BrushCleaning />
                  )}
                  {removing
                    ? "Removing"
                    : tab === "files"
                      ? chosen.length
                        ? `Move ${formatBytes(chosenBytes)} to Trash`
                        : "Move to Trash"
                      : chosen.length
                        ? `Remove ${formatBytes(chosenBytes)}`
                        : "Remove"}
                </Button>
              </div>
            </div>

            <div className="mb-5 flex gap-1 rounded-lg border bg-card/40 p-1 text-[13px]">
              {(
                [
                  ["space", "Free up space", formatBytes(total)],
                  ["files", "Largest files", files.length ? `${files.length}` : ""],
                ] as const
              ).map(([id, label, note]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={cn(
                    "flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors",
                    tab === id
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                  {note && (
                    <span className="text-xs font-normal tabular-nums text-muted-foreground">
                      {note}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {tab === "space" ? (
              <>
                {groups.length === 0 && (
                  <div className="rounded-xl border bg-card/40 px-4 py-3 text-[13px] text-muted-foreground">
                    Nothing worth removing right now.
                  </div>
                )}
                {groups.map((g) => {
                  const open = g.items.filter((i) => !i.blocked);
                  const every = open.length > 0 && open.every((i) => picked.has(i.id));
                  const size = g.items.reduce((n, i) => n + i.bytes, 0);
                  return (
                    <section key={g.id} className="mb-6">
                      <div className="mb-2 flex items-center gap-2.5 px-1">
                        <Checkbox
                          checked={every}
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
                      {g.hint && (
                        <p className="mb-2 px-1 text-xs text-muted-foreground">{g.hint}</p>
                      )}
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
            ) : (
              <>
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {KINDS.filter((k) => k.id === "all" || kindCounts.has(k.id)).map((k) => {
                    const c = kindCounts.get(k.id);
                    return (
                      <button
                        key={k.id}
                        type="button"
                        onClick={() => setKind(k.id)}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-xs transition-colors",
                          kind === k.id
                            ? "border-foreground/20 bg-foreground/10 text-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {k.label}
                        {c && (
                          <span className="ml-1.5 tabular-nums text-muted-foreground">
                            {formatBytes(c.bytes)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <p className="mb-2 px-1 text-xs text-muted-foreground">
                  Files over 100 MB in your home folder, biggest first. App data and hidden folders
                  are left out. Nothing here is selected for you, and removing moves it to the
                  Trash.
                </p>
                {shownFiles.length === 0 ? (
                  <div className="rounded-xl border bg-card/40 px-4 py-3 text-[13px] text-muted-foreground">
                    No files over 100 MB here.
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-xl border">
                    {shownFiles.map((i) => (
                      <Row
                        key={i.id}
                        item={i}
                        checked={picked.has(i.id)}
                        onChange={(v) => toggle(i.id, v)}
                        file
                      />
                    ))}
                  </div>
                )}
              </>
            )}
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
  file,
}: {
  item: CleanupItem;
  checked: boolean;
  onChange: (v: boolean) => void;
  /** A row in Largest files: where it is, when it changed, and a way to show it. */
  file?: boolean;
}) {
  const id = `cleanup-${item.id}`;
  const reveal = (e: React.MouseEvent) => {
    e.preventDefault();
    const path = item.paths[0];
    if (path)
      void request({ type: "path.reveal", path }).catch((err: Error) => showToast(err.message));
  };
  return (
    <label
      htmlFor={id}
      title={item.paths.join("\n")}
      className={cn(
        "group/row flex cursor-pointer items-start gap-3 border-b px-4 py-3 last:border-b-0 hover:bg-accent/40",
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
        <p
          className={cn(
            "mt-0.5 text-[12.5px] leading-snug text-muted-foreground",
            file && "truncate",
          )}
        >
          {item.detail}
        </p>
        {(item.blocked || (!item.safe && !file) || item.lastUsedAt || file) && (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
            {item.blocked ? (
              <span className="flex items-center gap-1 text-amber-500">
                <AlertTriangle className="size-3" /> {item.blocked}
              </span>
            ) : (
              !item.safe &&
              !file && <span className="text-amber-500/90">Check before removing</span>
            )}
            {item.lastUsedAt && (
              <span className="text-muted-foreground/80">
                {file || item.trash ? modified(item.lastUsedAt) : days(item.lastUsedAt)}
              </span>
            )}
            {(file || item.trash) && item.paths[0] && (
              <button
                type="button"
                onClick={reveal}
                className="flex items-center gap-1 text-muted-foreground/80 hover:text-foreground"
              >
                <FolderOpen className="size-3" /> Show in folder
              </button>
            )}
          </div>
        )}
      </div>
    </label>
  );
}
