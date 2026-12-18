import type { LocalCatalogModel, LocalModelsStatus } from "@rigcode/contracts";
import {
  Boxes,
  Check,
  Download,
  ExternalLink,
  HardDrive,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { onLocalProgress, request } from "../lib/connection";
import { set, showToast } from "../store";
import { confirmAction } from "./confirm";

const GB = 1024 ** 3;

export function formatBytes(b: number): string {
  if (b <= 0) return "0 GB";
  if (b >= 100 * GB) return `${Math.round(b / GB)} GB`;
  if (b >= GB) return `${(b / GB).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(b / 1024 ** 2))} MB`;
}

type PullProgress = { completed: number; total: number; line?: string };

/** Free, open models that run on this computer through Ollama. */
export function LocalModelsPanel() {
  const [status, setStatus] = useState<LocalModelsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<Record<string, PullProgress>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [runtimeLine, setRuntimeLine] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const s = await request<LocalModelsStatus>({ type: "local.status" });
      setStatus(s);
      setProgress((cur) => {
        const next: Record<string, PullProgress> = {};
        for (const p of s.pulling) next[p.id] = cur[p.id] ?? p;
        return next;
      });
    } catch (err) {
      showToast((err as Error).message);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(
    () =>
      onLocalProgress((msg) => {
        if (msg.model === "runtime") {
          setRuntimeLine(msg.status === "running" ? (msg.line ?? null) : null);
          return;
        }
        if (msg.status === "running") {
          setProgress((p) => ({
            ...p,
            [msg.model]: { completed: msg.completed, total: msg.total, line: msg.line },
          }));
          return;
        }
        setProgress((p) => {
          const { [msg.model]: _, ...rest } = p;
          return rest;
        });
        if (msg.status === "done")
          showToast(`${msg.model} is ready: pick it under Local models in the agent menu`, "info");
        if (msg.status === "error") showToast(msg.error ?? `Couldn't download ${msg.model}`);
        void load();
      }),
    [load],
  );

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy((b) => ({ ...b, [key]: true }));
    try {
      await fn();
    } catch (err) {
      showToast((err as Error).message);
    }
    setBusy((b) => ({ ...b, [key]: false }));
  };

  const installRuntime = () =>
    act("runtime", async () => {
      const s = await request<LocalModelsStatus>({ type: "local.installRuntime" });
      setStatus(s);
    });

  const pull = (m: LocalCatalogModel) =>
    act(m.id, async () => {
      if (status && m.memoryBytes > status.memoryBytes) {
        const ok = await confirmAction({
          title: `${m.name} may not run well here`,
          description: `It wants about ${formatBytes(m.memoryBytes)} of memory and this computer has ${formatBytes(status.memoryBytes)}. It will be slow and can make other apps sluggish.`,
          confirmLabel: "Download anyway",
        });
        if (!ok) return;
      }
      setProgress((p) => ({ ...p, [m.id]: { completed: 0, total: m.sizeBytes } }));
      await request({ type: "local.pull", model: m.id });
    });

  const remove = (id: string, size: number) =>
    act(id, async () => {
      const ok = await confirmAction({
        title: `Remove ${id}?`,
        description: `Frees ${formatBytes(size)} of disk. You can download it again any time.`,
        confirmLabel: "Remove",
        destructive: true,
      });
      if (!ok) return;
      setStatus(await request<LocalModelsStatus>({ type: "local.delete", model: id }));
    });

  const installed = new Map((status?.installed ?? []).map((m) => [m.id, m]));
  const extra = (status?.installed ?? []).filter((m) => !m.inCatalog);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-10">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight">Local models</h1>
            <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-muted-foreground">
              Free, open models that run entirely on this computer. No account, no usage limits, and
              your code never leaves the machine. Pick them under Local models in any thread's agent
              menu.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            {loading ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
            Refresh
          </Button>
        </div>

        {!status ? (
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <Spinner /> Checking this computer…
          </div>
        ) : (
          <>
            <StatusStrip status={status} />

            {!status.runtime.installed ? (
              <div className="mb-6 rounded-xl border bg-card/60 p-4">
                <div className="text-sm font-medium">Install Ollama first</div>
                <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                  Ollama is the free, open source app that runs these models. It downloads each
                  model from its official library and checks every file against its fingerprint.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {status.runtime.installCommand ? (
                    <Button size="sm" onClick={installRuntime} disabled={busy.runtime}>
                      {busy.runtime ? <Spinner className="size-3.5" /> : <Download />}
                      Install Ollama
                    </Button>
                  ) : null}
                  <Button size="sm" variant="outline" asChild>
                    <a href={status.runtime.downloadUrl} target="_blank" rel="noreferrer">
                      <ExternalLink /> ollama.com
                    </a>
                  </Button>
                  {status.runtime.installCommand && (
                    <code className="text-[11px] text-muted-foreground">
                      {status.runtime.installCommand}
                    </code>
                  )}
                </div>
                {runtimeLine && (
                  <p className="mt-2 truncate font-mono text-[11px] text-muted-foreground">
                    {runtimeLine}
                  </p>
                )}
              </div>
            ) : null}

            {status.runtime.installed && !status.agents.opencode && (
              <div className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-[13px]">
                <div className="font-medium">Add OpenCode to chat with these models</div>
                <p className="mt-1 text-muted-foreground">
                  OpenCode is the free, open source agent Rig uses for local models.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-3"
                  onClick={() => set({ view: "agents" })}
                >
                  Open Agents
                </Button>
              </div>
            )}

            <div className="space-y-2">
              {status.catalog.map((m) => (
                <ModelRow
                  key={m.id}
                  model={m}
                  memory={status.memoryBytes}
                  installed={installed.get(m.id)}
                  progress={progress[m.id]}
                  busy={!!busy[m.id]}
                  disabled={!status.runtime.installed}
                  onPull={() => void pull(m)}
                  onCancel={() => void request({ type: "local.cancel", model: m.id })}
                  onRemove={() => void remove(m.id, installed.get(m.id)?.sizeBytes ?? m.sizeBytes)}
                />
              ))}
            </div>

            {extra.length > 0 && (
              <div className="mt-8">
                <h2 className="mb-2 text-[13px] font-medium text-muted-foreground">
                  Also on this computer
                </h2>
                <div className="space-y-2">
                  {extra.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center gap-3 rounded-xl border bg-card/40 px-4 py-3"
                    >
                      <Boxes className="size-4 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{m.id}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatBytes(m.sizeBytes)}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!!busy[m.id]}
                        onClick={() => void remove(m.id, m.sizeBytes)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 /> Remove
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <p className="mt-8 text-xs leading-relaxed text-muted-foreground">
              In a thread, open the agent menu and pick a model under Local models. Bigger models
              are smarter but slower, and need the memory shown free while they run. Local models
              are less capable than Claude or Codex for large changes; they shine for questions,
              explanations and small edits.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function StatusStrip({ status }: { status: LocalModelsStatus }) {
  const { disk, runtime } = status;
  const usedPct = disk.totalBytes
    ? ((disk.totalBytes - disk.freeBytes) / disk.totalBytes) * 100
    : 0;
  return (
    <div className="mb-6 grid grid-cols-3 gap-2 text-[12px]">
      <div className="rounded-xl border bg-card/60 px-3 py-2.5">
        <div className="text-muted-foreground">Ollama</div>
        <div className="mt-0.5 flex items-center gap-1.5 font-medium">
          <span
            className={cn(
              "size-1.5 rounded-full",
              runtime.running
                ? "bg-emerald-500"
                : runtime.installed
                  ? "bg-amber-400"
                  : "bg-muted-foreground/40",
            )}
          />
          {runtime.running
            ? `Running${runtime.version ? ` ${runtime.version}` : ""}`
            : runtime.installed
              ? "Starts when needed"
              : "Not installed"}
        </div>
      </div>
      <div className="rounded-xl border bg-card/60 px-3 py-2.5">
        <div className="text-muted-foreground">Models on disk</div>
        <div className="mt-0.5 font-medium">
          {status.installed.length
            ? `${status.installed.length} · ${formatBytes(disk.modelsBytes)}`
            : "None yet"}
        </div>
      </div>
      <div className="rounded-xl border bg-card/60 px-3 py-2.5">
        <div className="flex items-center gap-1 text-muted-foreground">
          <HardDrive className="size-3" /> Free disk
        </div>
        <div className="mt-0.5 font-medium whitespace-nowrap">
          {formatBytes(disk.freeBytes)}
          <span className="hidden font-normal text-muted-foreground sm:inline">
            {" "}
            of {formatBytes(disk.totalBytes)}
          </span>
        </div>
        <Progress value={usedPct} className="mt-1.5 h-0.5" />
      </div>
    </div>
  );
}

function ModelRow({
  model: m,
  memory,
  installed,
  progress,
  busy,
  disabled,
  onPull,
  onCancel,
  onRemove,
}: {
  model: LocalCatalogModel;
  memory: number;
  installed?: { sizeBytes: number; loadedBytes: number | null };
  progress?: PullProgress;
  busy: boolean;
  disabled: boolean;
  onPull: () => void;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const fits = m.memoryBytes <= memory;
  const pct = progress?.total ? (progress.completed / progress.total) * 100 : 0;
  return (
    <div
      className={cn(
        "rounded-xl border bg-card/40 px-4 py-3",
        m.recommended && !installed && "border-primary/40",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium">{m.name}</span>
            <span className="text-xs text-muted-foreground">{m.maker}</span>
            {m.recommended && (
              <span className="rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-medium text-primary">
                Best for this computer
              </span>
            )}
            {installed && (
              <span className="flex items-center gap-0.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                <Check className="size-3" /> Installed
                {installed.loadedBytes ? " · in memory" : ""}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">{m.blurb}</p>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
            <span>
              Disk{" "}
              {installed ? formatBytes(installed.sizeBytes) : `about ${formatBytes(m.sizeBytes)}`}
            </span>
            <span className={cn(!fits && "text-amber-600 dark:text-amber-400")}>
              Memory {formatBytes(m.memoryBytes)}
              {!fits && ` (this computer has ${formatBytes(memory)})`}
            </span>
            <span>{m.license}</span>
            <a
              href={m.url}
              target="_blank"
              rel="noreferrer"
              className="font-mono underline-offset-2 hover:text-foreground hover:underline"
            >
              {m.id}
            </a>
          </div>
        </div>
        <div className="shrink-0">
          {progress ? (
            <Button size="sm" variant="ghost" onClick={onCancel} className="text-muted-foreground">
              <X /> Cancel
            </Button>
          ) : installed ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={onRemove}
              className="text-muted-foreground hover:text-destructive"
            >
              {busy ? <Spinner className="size-3.5" /> : <Trash2 />} Remove
            </Button>
          ) : (
            <Button
              size="sm"
              variant={m.recommended ? "default" : "outline"}
              disabled={busy || disabled}
              onClick={onPull}
            >
              {busy ? <Spinner className="size-3.5" /> : <Download />} Install
            </Button>
          )}
        </div>
      </div>
      {progress && (
        <div className="mt-2.5">
          <Progress value={pct} />
          <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
            <span>{progress.line ?? "Starting"}</span>
            <span>
              {formatBytes(progress.completed)} of {formatBytes(progress.total)} · {Math.round(pct)}
              %
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
