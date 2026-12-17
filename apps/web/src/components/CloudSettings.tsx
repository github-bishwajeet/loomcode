import type { CloudProject, CloudStatus, Project } from "@rigcode/contracts";
import { CloudIcon, Copy, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { request } from "../lib/connection";
import { set, useRig } from "../store";
import { confirmAction } from "./confirm";

const ago = (t: number | null) => {
  if (!t) return "never";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};

const STATE: Record<string, string> = {
  Available: "Running",
  Shutdown: "Asleep",
  ShuttingDown: "Going to sleep",
  Starting: "Waking up",
  Provisioning: "Being created",
  Rebuilding: "Rebuilding",
  Creating: "Being created",
  Deleted: "Deleted on GitHub",
};

function copy(text: string) {
  void navigator.clipboard.writeText(text).then(() => toast.success("Copied"));
}

/**
 * Settings → Cloud: a GitHub Codespace per project that carries on when this computer is off.
 * The phone switches to it, it works from a snapshot of this computer, and its work comes back.
 */
export function CloudSettings() {
  const status = useRig((s) => s.cloud);
  const projects = useRig((s) => s.projects);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      set({ cloud: await request<CloudStatus>({ type: "cloud.status" }) });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    try {
      await fn();
      if (done) toast.success(done);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!status)
    return (
      <div className="flex justify-center px-4 py-8">
        <Spinner className="size-4" />
      </div>
    );
  if (status.isCloud)
    return (
      <p className="px-4 py-4 text-[13px] text-muted-foreground">
        This Rig is a cloud computer. Manage it from Rig on your own computer.
      </p>
    );

  const withScope = status.accounts.filter((a) => a.codespaceScope);
  const byProject = new Map(status.projects.map((p) => [p.projectId, p]));
  const list = Object.values(projects).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <div className="px-4 py-3 text-[13px] text-muted-foreground">
        A cloud computer is a GitHub Codespace on your own GitHub account that keeps a project going
        while this computer is off. Your phone switches to it, it starts from a snapshot of this
        computer (uncommitted changes, threads, agent memory), and what it does comes back here.
        GitHub gives personal accounts about 60 hours a month of it for free, and Rig puts it to
        sleep when nothing is happening.
      </div>

      {!status.ghInstalled ? (
        <Notice>
          Install the GitHub CLI (gh) and sign in with <Code>gh auth login</Code> first.
        </Notice>
      ) : withScope.length === 0 ? (
        <Notice>
          <p>
            gh needs permission to create codespaces. Run this in a terminal, approve it in the
            browser, then check again:
          </p>
          <CopyLine text="gh auth refresh -h github.com -s codespace" />
          {status.accounts.length > 1 && (
            <p className="text-xs">
              That adds it to gh's active account. For another one, run{" "}
              <Code>gh auth switch --user NAME</Code> first.
            </p>
          )}
          <Button size="sm" variant="outline" onClick={() => void load()}>
            <RefreshCw /> Check again
          </Button>
        </Notice>
      ) : null}

      {list.map((p) => (
        <ProjectRow
          key={p.id}
          project={p}
          cloud={byProject.get(p.id) ?? null}
          progress={status.progress[p.id] ?? null}
          error={status.errors[p.id] ?? null}
          busy={busy}
          canSetUp={withScope.length > 0}
          act={act}
        />
      ))}

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
        <div className="min-w-0">
          <div className="text-[13px] font-medium">Go to sleep after</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            With no agent working and no phone connected. Waking up takes about a minute.
          </div>
        </div>
        <Select
          value={String(status.settings.idleMinutes)}
          onValueChange={(v) =>
            void act("settings", () => request({ type: "cloud.settings", idleMinutes: Number(v) }))
          }
        >
          <SelectTrigger size="sm" className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[5, 10, 15, 30, 60].map((m) => (
              <SelectItem key={m} value={String(m)}>
                {m} minutes
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
        <div className="min-w-0">
          <div className="text-[13px] font-medium">Switch the phone by itself</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            When this computer is offline, the phone moves to the cloud computer, and back once this
            computer is online again.
          </div>
        </div>
        <Switch
          checked={status.settings.autoSwitch}
          onCheckedChange={(on) =>
            void act("settings", () => request({ type: "cloud.settings", autoSwitch: on }))
          }
        />
      </div>
      <div className="space-y-2 px-4 py-3 text-xs text-muted-foreground">
        <p className="text-[13px] font-medium text-foreground">Signing the agents in</p>
        <p>
          The agents in the cloud need your sign-in once (Rig doesn't copy your logins there). Open
          the codespace in the browser, or a terminal in a cloud thread on the phone, and run:
        </p>
        <CopyLine text="claude" note="Claude Code: then /login" />
        <CopyLine text="codex login --device-auth" note="Codex" />
        <CopyLine text="gemini" note="Gemini CLI" />
      </div>
    </>
  );
}

function ProjectRow({
  project,
  cloud,
  progress,
  error,
  busy,
  canSetUp,
  act,
}: {
  project: Project;
  cloud: CloudProject | null;
  progress: string | null;
  error: string | null;
  busy: string | null;
  canSetUp: boolean;
  act: (key: string, fn: () => Promise<unknown>, done?: string) => Promise<void>;
}) {
  const id = project.id;
  const remove = async () => {
    const ok = await confirmAction({
      title: `Remove ${project.name}'s cloud computer?`,
      description:
        "Deletes its codespace, the rig-cloud branch and its snapshots on GitHub. Changes it made that you haven't brought back stay on their rig-away branch.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (ok)
      await act(`remove:${id}`, () => request({ type: "cloud.remove", projectId: id }), "Removed");
  };
  const asleep = cloud?.state === "Shutdown";
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <CloudIcon className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{project.name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {progress ? (
              <span className="flex items-center gap-1.5">
                <Spinner className="size-3" /> {progress}
              </span>
            ) : cloud ? (
              <>
                {STATE[cloud.state ?? ""] ?? cloud.state ?? "Can't reach GitHub"} ·{" "}
                {cloud.repo.owner}/{cloud.repo.repo} · snapshot {ago(cloud.lastSyncAt)}
                {cloud.lastSyncError && (
                  <span className="text-destructive"> · {cloud.lastSyncError}</span>
                )}
              </>
            ) : (
              "No cloud computer"
            )}
          </div>
        </div>
        {cloud ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null}
              onClick={() =>
                void act(
                  `sync:${id}`,
                  () => request({ type: "cloud.sync", projectId: id }),
                  "Snapshot uploaded",
                )
              }
            >
              {busy === `sync:${id}` ? <Spinner /> : <RefreshCw />} Sync
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={busy !== null}
              onClick={() =>
                void act(`wake:${id}`, () =>
                  request({ type: asleep ? "cloud.wake" : "cloud.stop", projectId: id }),
                )
              }
            >
              {asleep ? "Wake" : "Sleep"}
            </Button>
            {cloud.webUrl && (
              <Button size="icon-xs" variant="ghost" asChild aria-label="Open in the browser">
                <a href={cloud.webUrl} target="_blank" rel="noreferrer">
                  <ExternalLink />
                </a>
              </Button>
            )}
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Remove"
              disabled={busy !== null}
              onClick={() => void remove()}
            >
              <Trash2 />
            </Button>
          </div>
        ) : (
          !progress && (
            <Button
              size="xs"
              variant="outline"
              disabled={!canSetUp || busy !== null}
              onClick={() =>
                void act(`setup:${id}`, () => request({ type: "cloud.setup", projectId: id }))
              }
            >
              Set up
            </Button>
          )
        )}
      </div>
      {error && !progress && <p className="text-xs text-destructive">{error}</p>}
      {cloud?.pendingWork && <PendingWork projectId={id} cloud={cloud} busy={busy} act={act} />}
    </div>
  );
}

function PendingWork({
  projectId,
  cloud,
  busy,
  act,
}: {
  projectId: string;
  cloud: CloudProject;
  busy: string | null;
  act: (key: string, fn: () => Promise<unknown>, done?: string) => Promise<void>;
}) {
  const work = cloud.pendingWork;
  if (!work) return null;
  const bring = (apply: boolean) =>
    act(
      `bring:${projectId}`,
      async () => {
        const r = await request<{ applied: boolean; conflicts: string[] }>({
          type: "cloud.bringBack",
          projectId,
          apply,
        });
        if (r.conflicts.length)
          toast.warning(
            `Brought back with conflicts in ${r.conflicts.join(", ")}. Resolve them in the Changes panel.`,
          );
      },
      apply ? "The cloud's changes are in your files" : `Left on ${work.branch}`,
    );
  return (
    <div className="space-y-2 rounded-lg border bg-background/60 p-3">
      <p className="text-[13px] font-medium">
        The cloud computer changed {work.files.length} file{work.files.length === 1 ? "" : "s"}{" "}
        {ago(work.at)}
      </p>
      <ul className="max-h-28 overflow-y-auto font-mono text-xs text-muted-foreground">
        {work.files.map((f) => (
          <li key={f} className="truncate">
            {f}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Its threads are already here. Bring the files into this project folder, or keep them on the{" "}
        {work.branch} branch on GitHub to merge yourself.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy !== null} onClick={() => void bring(true)}>
          {busy === `bring:${projectId}` && <Spinner />}
          Bring into my files
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy !== null}
          onClick={() => void bring(false)}
        >
          Keep on the branch
        </Button>
      </div>
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <div className="space-y-2 bg-amber-500/5 px-4 py-3 text-[13px]">{children}</div>;
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-foreground/8 px-1 py-0.5 font-mono text-xs">{children}</code>;
}

function CopyLine({ text, note }: { text: string; note?: string }) {
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-md bg-foreground/6 px-2 py-1 font-mono text-xs text-foreground">
        {text}
      </code>
      {note && <span className="shrink-0 text-xs text-muted-foreground">{note}</span>}
      <Button size="icon-xs" variant="ghost" aria-label="Copy" onClick={() => copy(text)}>
        <Copy />
      </Button>
    </div>
  );
}
