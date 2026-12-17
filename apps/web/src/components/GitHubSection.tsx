import type { GitHubStatus, GitPushResult, GitStatus, PullRequest } from "@rigcode/contracts";
import {
  ArrowUpFromLine,
  CircleCheck,
  CircleDot,
  CircleX,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Rocket,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { runShip } from "@/lib/git-ship";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { SHIP_NOW_EVENT, takeShipNow } from "../lib/shortcuts";
import { showToast } from "../store";
import { ActionButton } from "./ActionButton";
import { ShipDialog } from "./ShipDialog";

const open = (url: string) => window.open(url, "_blank", "noopener");

/** Checks and review of a pull request in one line. */
export function PrChecks({ pr, className }: { pr: PullRequest; className?: string }) {
  const { passed, failed, pending } = pr.checks;
  return (
    <span className={cn("flex items-center gap-2 tabular-nums", className)}>
      {failed > 0 && (
        <span className="flex items-center gap-0.5 text-red-400">
          <CircleX className="size-3" /> {failed}
        </span>
      )}
      {pending > 0 && (
        <span className="flex items-center gap-0.5 text-amber-300">
          <CircleDot className="size-3" /> {pending}
        </span>
      )}
      {passed > 0 && (
        <span className="flex items-center gap-0.5 text-emerald-400">
          <CircleCheck className="size-3" /> {passed}
        </span>
      )}
      {!passed && !failed && !pending && <span className="text-muted-foreground">No checks</span>}
      {pr.review === "approved" && <span className="text-emerald-400">Approved</span>}
      {pr.review === "changes_requested" && <span className="text-red-400">Changes requested</span>}
    </span>
  );
}

export function PrIcon({ pr, className }: { pr: PullRequest; className?: string }) {
  if (pr.state === "merged") return <GitMerge className={cn("text-violet-400", className)} />;
  if (pr.state === "closed")
    return <GitPullRequestClosed className={cn("text-red-400", className)} />;
  if (pr.draft) return <GitPullRequestDraft className={cn("text-muted-foreground", className)} />;
  return <GitPullRequest className={cn("text-emerald-400", className)} />;
}

export type GitHubShipState = {
  hasPending: boolean;
  canCommit: boolean;
  commitMessage: string;
  /** Empty = commit every changed file. */
  commitPaths: string[];
};

function shipToasts(
  r: Awaited<ReturnType<typeof runShip>>,
  opts: { existingPr?: PullRequest | null },
) {
  const parts: string[] = [];
  if (r.committed) parts.push(`Committed ${r.committed.sha}`);
  if (r.pr) {
    if (r.pr.created) parts.push("Pull request opened");
    else parts.push("Finish the pull request on GitHub");
  } else if (r.pushed) parts.push(`Pushed ${r.pushed.branch}`);
  else if (opts.existingPr) parts.push(`Updated #${opts.existingPr.number}`);
  if (parts.length) showToast(parts.join(" · "), "info");
}

/**
 * Push the branch and open or follow its pull request. Pushing uses your own Git sign-in; creating
 * the PR uses the GitHub CLI when it's set up, else opens GitHub's "new pull request" page.
 */
export function GitHubSection(props: {
  projectId: string;
  threadId?: string;
  status: GitStatus;
  /** Changes whenever the panel refreshes. */
  version: number;
  agentRunning: boolean;
  defaultTitle: string;
  ship?: GitHubShipState;
  onChanged: () => void;
  /** Called after a successful ship when local commit fields should reset. */
  onShipped?: () => void;
}) {
  const { projectId, threadId, status, version, agentRunning, ship } = props;
  const [gh, setGh] = useState<GitHubStatus | null>(null);
  const [ghReady, setGhReady] = useState(false);
  const [busy, setBusy] = useState<null | "push" | "ship">(null);
  const [shipDialog, setShipDialog] = useState(false);
  const onShipClickRef = useRef<() => void>(() => {});

  // biome-ignore lint/correctness/useExhaustiveDependencies: version re-runs this on refresh
  useEffect(() => {
    let stale = false;
    setGhReady(false);
    void request<GitHubStatus>({ type: "git.github", projectId, threadId })
      .then((r) => {
        if (stale) return;
        setGh(r);
        setGhReady(true);
      })
      .catch(() => {
        if (stale) return;
        setGh(null);
        setGhReady(true);
      });
    return () => {
      stale = true;
    };
  }, [projectId, threadId, version]);

  const visible = !!gh?.repo && status.isRepo;
  const branch = gh?.branch;
  const base = status.worktree?.base ?? gh?.defaultBranch ?? "main";
  const unpushed = !status.upstream || status.ahead > 0;
  const pr = gh?.pr && gh.pr.state !== "closed" ? gh.pr : null;
  const canPr = !!branch && branch !== base && !pr;
  const hasPending = !!ship?.hasPending;
  const willCommit = hasPending && !!ship?.canCommit;
  const needsPush = willCommit || unpushed;
  const canShip =
    visible &&
    !!branch &&
    !status.detached &&
    !agentRunning &&
    !busy &&
    (willCommit || needsPush || canPr);

  const shipWhy = (() => {
    if (!visible) return "Ship needs a GitHub remote on this project";
    if (agentRunning) return "Available when the agent finishes";
    if (!branch) return "Check out a branch first";
    if (status.detached) return "Check out a branch (HEAD is detached)";
    if (hasPending && !ship!.canCommit) return "Resolve conflicts or add a commit message to ship";
    if (!willCommit && !needsPush && !canPr) return "Nothing to ship";
    if (canPr)
      return gh!.gh === "ready"
        ? "Commit (if needed), push, and open a pull request"
        : "Commit (if needed), push, and open GitHub to finish the pull request";
    if (pr) return `Commit (if needed) and push updates to pull request #${pr.number}`;
    return "Commit (if needed) and push to GitHub";
  })();

  const executeShip = async (opts: {
    commit: { message: string; paths: string[] } | null;
    pr: { title: string; body: string; base: string; draft: boolean } | null;
  }) => {
    setBusy("ship");
    try {
      const r = await runShip(projectId, threadId, {
        commit: opts.commit ?? undefined,
        pr: opts.pr ?? undefined,
        push: !opts.pr && (willCommit || unpushed),
      });
      if (r.pr?.url) open(r.pr.url);
      else if (pr?.url && (r.pushed || r.committed)) open(pr.url);
      shipToasts(r, { existingPr: pr });
      setShipDialog(false);
      props.onShipped?.();
    } catch (e) {
      showToast((e as Error).message);
    }
    setBusy(null);
    props.onChanged();
  };

  const onShipClick = () => {
    if (!canShip) {
      showToast(shipWhy);
      return;
    }
    const needsDialog = (hasPending && ship!.canCommit) || canPr;
    if (needsDialog) {
      setShipDialog(true);
      return;
    }
    void executeShip({ commit: null, pr: null });
  };
  onShipClickRef.current = onShipClick;

  // ⌘⇧↩ / command palette: run when Changes was already open.
  useEffect(() => {
    const onShip = () => onShipClickRef.current();
    window.addEventListener(SHIP_NOW_EVENT, onShip);
    return () => window.removeEventListener(SHIP_NOW_EVENT, onShip);
  }, []);

  // ⌘⇧↩ when Changes was closed: ship (or explain) once GitHub status is ready.
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry the queued ship when GitHub status refreshes
  useEffect(() => {
    if (!ghReady) return;
    if (!takeShipNow()) return;
    onShipClickRef.current();
  }, [ghReady, gh]);

  const pushNow = async () => {
    setBusy("push");
    try {
      const r = await request<GitPushResult>({ type: "git.push", projectId, threadId });
      showToast(`Pushed ${r.branch} to GitHub.`, "info");
    } catch (e) {
      showToast((e as Error).message);
    }
    setBusy(null);
    props.onChanged();
  };

  if (!visible || !gh?.repo) return null;

  const shipPrimary = canShip && (willCommit || canPr || (needsPush && !hasPending));

  return (
    <div className="space-y-2 border-b px-3 py-2.5 text-xs">
      <div className="flex items-center gap-2 text-muted-foreground">
        <button
          type="button"
          onClick={() => open(gh.repo?.url ?? "")}
          className="truncate font-medium text-foreground/90 hover:underline"
        >
          {gh.repo.owner}/{gh.repo.repo}
        </button>
        {branch && <span className="truncate font-mono">{branch}</span>}
      </div>

      {pr && (
        <button
          type="button"
          onClick={() => open(pr.url)}
          className="flex w-full items-center gap-2 rounded-lg border bg-card/70 px-2.5 py-2 text-left hover:bg-card"
        >
          <PrIcon pr={pr} className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-foreground">
              #{pr.number} {pr.title}
            </span>
            <span className="mt-0.5 flex items-center gap-2 text-muted-foreground">
              {pr.state === "merged" ? "Merged" : pr.draft ? "Draft" : "Open"} into {pr.base}
              <PrChecks pr={pr} />
            </span>
          </span>
          <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      )}

      <div className="flex flex-wrap gap-2">
        <ActionButton
          icon={<Rocket size={13} />}
          label={canPr ? "Ship pull request" : pr ? "Ship to PR" : "Ship"}
          busy={busy === "ship"}
          disabled={!canShip}
          why={shipWhy}
          onClick={() => onShipClick()}
          primary={shipPrimary}
        />
        <ActionButton
          icon={<ArrowUpFromLine size={13} />}
          label={
            !status.upstream
              ? "Publish branch"
              : status.ahead > 0
                ? `Push ${status.ahead} commit${status.ahead === 1 ? "" : "s"}`
                : "Pushed"
          }
          busy={busy === "push"}
          disabled={!!busy || !unpushed || !branch || agentRunning}
          why={
            !branch
              ? "Check out a branch first"
              : !unpushed
                ? "GitHub has every commit"
                : agentRunning
                  ? "Available when the agent finishes"
                  : `Push ${branch} to origin`
          }
          onClick={() => void pushNow()}
          primary={unpushed && !shipPrimary}
        />
      </div>

      {shipDialog && (
        <ShipDialog
          busy={busy === "ship"}
          pending={
            hasPending && ship!.canCommit
              ? { message: ship!.commitMessage, paths: ship!.commitPaths }
              : null
          }
          pr={
            canPr
              ? {
                  defaultTitle: props.defaultTitle,
                  base,
                  viaBrowser: gh.gh !== "ready",
                }
              : null
          }
          onClose={() => setShipDialog(false)}
          onSubmit={(opts) => void executeShip(opts)}
        />
      )}
    </div>
  );
}

/** The thread's pull request in the header, if its branch has one. Refreshes every minute. */
export function PrBadge(props: { projectId: string; threadId?: string; running: boolean }) {
  const { projectId, threadId, running } = props;
  const [pr, setPr] = useState<PullRequest | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a finished turn may have opened one
  useEffect(() => {
    let stale = false;
    const load = () =>
      void request<GitHubStatus>({ type: "git.github", projectId, threadId })
        .then((r) => !stale && setPr(r.pr))
        .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => {
      stale = true;
      clearInterval(t);
    };
  }, [projectId, threadId, running]);
  if (!pr) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      title={`${pr.title} (opens GitHub)`}
      onClick={() => open(pr.url)}
      className="h-7 gap-1.5 border-transparent px-2 text-xs font-normal text-muted-foreground shadow-none hover:bg-accent hover:text-foreground"
    >
      <PrIcon pr={pr} />#{pr.number}
      <PrChecks pr={pr} className="text-xs" />
    </Button>
  );
}
