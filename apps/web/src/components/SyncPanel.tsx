import type {
  ExternalSession,
  SyncImportResult,
  SyncListResult,
  SyncSource,
} from "@rigcode/contracts";
import { Import, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { displayName } from "../lib/providers";
import { showToast, useRig } from "../store";
import { ProviderIcon } from "./ProviderIcon";

const SOURCES: { id: SyncSource; label: string }[] = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "cursor", label: "Cursor" },
  { id: "t3", label: "T3 Code" },
  { id: "opencode", label: "OpenCode" },
  { id: "gemini", label: "Gemini" },
];

function relativeTime(ms: number): string {
  if (!ms) return "";
  const sec = Math.round((Date.now() - ms) / 1000);
  if (sec < 60) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 48) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  return `${day}d ago`;
}

function shortPath(path: string): string {
  return path.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

/** Pick chats/projects from other agents and add them to Rig. */
export function SyncPanel() {
  const providers = useRig((s) => s.providers);
  const [source, setSource] = useState<SyncSource | "all">("all");
  const [data, setData] = useState<SyncListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await request<SyncListResult>({
        type: "sync.list",
        sources: source === "all" ? undefined : [source],
      });
      setData(result);
      setSelected(new Set());
    } catch (err) {
      showToast((err as Error).message);
    }
    setLoading(false);
  }, [source]);

  useEffect(() => {
    void load();
  }, [load]);

  const sessions = useMemo(() => {
    const list = data?.sessions ?? [];
    if (source === "all") return list;
    return list.filter((s) => s.source === source);
  }, [data, source]);

  // Already-imported threads can still be selected to backfill empty history.
  const selectable = sessions.filter((s) => s.pathExists);
  const allSelected = selectable.length > 0 && selectable.every((s) => selected.has(s.id));

  function toggle(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleAll(on: boolean) {
    if (!on) {
      setSelected(new Set());
      return;
    }
    setSelected(new Set(selectable.map((s) => s.id)));
  }

  async function doImport() {
    if (!data) return;
    const items = data.sessions.filter((s) => selected.has(s.id));
    if (!items.length) return;
    setImporting(true);
    try {
      const result = await request<SyncImportResult>({
        type: "sync.import",
        items: items.map((s) => ({
          source: s.source,
          provider: s.provider,
          cwd: s.cwd,
          sessionId: s.sessionId,
          title: s.title,
        })),
      });
      const bits: string[] = [];
      if (result.threadsAdded) bits.push(`${result.threadsAdded} thread${result.threadsAdded === 1 ? "" : "s"}`);
      if (result.projectsAdded)
        bits.push(`${result.projectsAdded} project${result.projectsAdded === 1 ? "" : "s"}`);
      if (result.skipped) bits.push(`${result.skipped} skipped`);
      showToast(
        bits.length ? `Added ${bits.join(", ")}` : "Nothing new to add",
        result.errors.length ? "error" : "info",
      );
      if (result.errors.length) showToast(result.errors.slice(0, 2).join(" · "));
      await load();
    } catch (err) {
      showToast((err as Error).message);
    }
    setImporting(false);
  }

  const sourceCounts = useMemo(() => {
    const map = new Map<SyncSource, number>();
    for (const s of data?.sources ?? []) map.set(s.id, s.count);
    return map;
  }, [data]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex shrink-0 items-start justify-between gap-3 border-b px-6 py-5">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight">Sync</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Pull in projects and chats from tools on this Mac. Rig imports the visible message
            history and resumes the same session when you send the next message.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={() => void doImport()}
            disabled={importing || selected.size === 0}
          >
            {importing ? <Spinner className="size-3.5" /> : <Import className="size-3.5" />}
            Add {selected.size > 0 ? selected.size : ""}
          </Button>
        </div>
      </div>

      <div className="flex shrink-0 gap-1 overflow-x-auto border-b px-4 py-2">
        <SourceChip
          label="All"
          active={source === "all"}
          count={data?.sessions.length}
          onClick={() => setSource("all")}
        />
        {SOURCES.map((s) => (
          <SourceChip
            key={s.id}
            label={s.label}
            active={source === s.id}
            count={sourceCounts.get(s.id)}
            onClick={() => setSource(s.id)}
          />
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-muted-foreground">
            <Spinner /> Scanning…
          </div>
        ) : sessions.length === 0 ? (
          <div className="px-2 py-16 text-center text-[13px] text-muted-foreground">
            Nothing found for {source === "all" ? "these tools" : SOURCES.find((s) => s.id === source)?.label}.
            {data?.sources.find((s) => s.id === source && s.error)?.error
              ? ` (${data.sources.find((s) => s.id === source)?.error})`
              : ""}
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-1">
            <label className="mb-2 flex items-center gap-2 px-2 text-[12px] text-muted-foreground">
              <Checkbox
                checked={allSelected}
                onCheckedChange={(v) => toggleAll(v === true)}
                disabled={selectable.length === 0}
              />
              Select all available ({selectable.length})
            </label>
            {sessions.map((s) => (
              <SessionRow
                key={s.id}
                session={s}
                providerLabel={displayName(
                  providers.find((p) => p.id === s.provider),
                  s.provider,
                )}
                checked={selected.has(s.id)}
                onCheckedChange={(on) => toggle(s.id, on)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SourceChip({
  label,
  active,
  count,
  onClick,
}: {
  label: string;
  active: boolean;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "shrink-0 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      {label}
      {typeof count === "number" && (
        <span className="ml-1.5 tabular-nums opacity-60">{count}</span>
      )}
    </button>
  );
}

function SessionRow({
  session: s,
  providerLabel,
  checked,
  onCheckedChange,
}: {
  session: ExternalSession;
  providerLabel: string;
  checked: boolean;
  onCheckedChange: (on: boolean) => void;
}) {
  const disabled = !s.pathExists || s.alreadyImported;
  return (
    <label
      className={cn(
        "flex min-w-0 cursor-pointer items-start gap-3 rounded-lg px-2 py-2.5 transition-colors",
        disabled ? "opacity-50" : "hover:bg-muted/40",
        checked && !disabled && "bg-muted/50",
      )}
    >
      <Checkbox
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onCheckedChange(v === true)}
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <ProviderIcon id={s.provider} size={14} />
          <span className="min-w-0 truncate text-[13px] font-medium">{s.title}</span>
          {s.alreadyImported && (
            <span className="shrink-0 text-[11px] text-muted-foreground">
              In Rig — re-add refreshes history
            </span>
          )}
          {!s.pathExists && (
            <span className="shrink-0 text-[11px] text-amber-500">Folder missing</span>
          )}
          {!s.sessionId && s.pathExists && !s.alreadyImported && (
            <span className="shrink-0 text-[11px] text-muted-foreground">Project</span>
          )}
        </div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-[12px] text-muted-foreground">
          <span className="truncate">{shortPath(s.cwd)}</span>
          <span className="opacity-40">·</span>
          <span>{providerLabel}</span>
          {s.updatedAt > 0 && (
            <>
              <span className="opacity-40">·</span>
              <span>{relativeTime(s.updatedAt)}</span>
            </>
          )}
        </div>
        {s.preview && (
          <p className="mt-1 line-clamp-1 text-[12px] text-muted-foreground/80">{s.preview}</p>
        )}
      </div>
    </label>
  );
}
