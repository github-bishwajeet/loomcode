import type {
  CreatePrResult,
  GitHubStatus,
  GitPushResult,
  GitStatus,
  PullRequest,
} from "@rigcode/contracts";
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
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { showToast } from "../store";
import { ActionButton } from "./ActionButton";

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
  onChanged: () => void;
}) {
  const { projectId, threadId, status, version, agentRunning } = props;
  const [gh, setGh] = useState<GitHubStatus | null>(null);
  const [busy, setBusy] = useState<null | "push" | "pr">(null);
  const [dialog, setDialog] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version re-runs this on refresh
  useEffect(() => {
    let stale = false;
    void request<GitHubStatus>({ type: "git.github", projectId, threadId })
      .then((r) => !stale && setGh(r))
      .catch(() => !stale && setGh(null));
    return () => {
      stale = true;
    };
  }, [projectId, threadId, version]);

  if (!gh?.repo || !status.hasCommits) return null;
  const branch = gh.branch;
  const base = status.worktree?.base ?? gh.defaultBranch ?? "main";
  const unpushed = !status.upstream || status.ahead > 0;
  const pr = gh.pr && gh.pr.state !== "closed" ? gh.pr : null;
  const canPr = !!branch && branch !== base && !pr;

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
          primary={unpushed && !canPr}
        />
        {canPr && (
          <ActionButton
            icon={<GitPullRequest size={13} />}
            label="Create pull request"
            busy={busy === "pr"}
            disabled={!!busy || agentRunning}
            why={
              gh.gh === "ready"
                ? `Pushes ${branch} and opens a pull request into ${base}`
                : `Pushes ${branch} and opens GitHub to finish the pull request${gh.gh === "missing" ? " (install the GitHub CLI to do it here)" : " (sign in with gh auth login to do it here)"}`
            }
            onClick={() => setDialog(true)}
            primary
          />
        )}
      </div>

      {dialog && (
        <CreatePrDialog
          base={base}
          defaultTitle={props.defaultTitle}
          viaBrowser={gh.gh !== "ready"}
          onClose={() => setDialog(false)}
          onSubmit={async (opts) => {
            setBusy("pr");
            try {
              const r = await request<CreatePrResult>({
                type: "git.createPr",
                projectId,
                threadId,
                ...opts,
              });
              open(r.url);
              showToast(
                r.created ? "Pull request opened." : "Finish the pull request on GitHub.",
                "info",
              );
              setDialog(false);
            } catch (e) {
              showToast((e as Error).message);
            }
            setBusy(null);
            props.onChanged();
          }}
          busy={busy === "pr"}
        />
      )}
    </div>
  );
}

function CreatePrDialog(props: {
  base: string;
  defaultTitle: string;
  viaBrowser: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (opts: { title: string; body: string; base: string; draft: boolean }) => void;
}) {
  const [title, setTitle] = useState(props.defaultTitle);
  const [body, setBody] = useState("");
  const [base, setBase] = useState(props.base);
  const [draft, setDraft] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create pull request</DialogTitle>
          <DialogDescription>
            {props.viaBrowser
              ? "Rig pushes the branch, then opens GitHub with this filled in."
              : "Rig pushes the branch and opens the pull request with the GitHub CLI."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" />
          <Textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="What changed and why (optional)"
            className="min-h-28 text-sm"
          />
          <div className="flex items-center gap-4 text-sm">
            <label htmlFor="pr-base" className="flex items-center gap-2">
              <span className="text-muted-foreground">Into</span>
              <Input
                id="pr-base"
                value={base}
                onChange={(e) => setBase(e.target.value)}
                className="h-8 w-40 font-mono text-xs"
              />
            </label>
            <label htmlFor="pr-draft" className="flex items-center gap-2">
              <Checkbox
                id="pr-draft"
                checked={draft}
                onCheckedChange={(v) => setDraft(v === true)}
              />
              Draft
            </label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            disabled={!title.trim() || !base.trim() || props.busy}
            onClick={() => props.onSubmit({ title: title.trim(), body, base: base.trim(), draft })}
          >
            {props.busy && <Spinner />} {props.viaBrowser ? "Push and open GitHub" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
