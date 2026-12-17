import type {
  BrowserPreviewResult,
  GitCommitResult,
  GitDiff,
  GitFile,
  GitMergeResult,
  GitStatus,
  GitUpdateResult,
} from "@rigcode/contracts";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequestArrow,
  Globe,
  RefreshCw,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { suggestCommitMessage } from "@/lib/suggest-commit-message";
import { cn } from "@/lib/utils";
import { request } from "../lib/connection";
import { useMacInset } from "../lib/narrow";
import { takeShipNow } from "../lib/shortcuts";
import { showToast } from "../store";
import { ActionButton } from "./ActionButton";
import { confirmAction } from "./confirm";
import { UnifiedDiff } from "./Diff";
import { GitHubSection } from "./GitHubSection";
import { IconButton } from "./IconButton";

const KIND: Record<GitFile["kind"], { letter: string; className: string; label: string }> = {
  modified: { letter: "M", className: "text-amber-400", label: "Modified" },
  added: { letter: "A", className: "text-emerald-400", label: "Added" },
  untracked: { letter: "U", className: "text-emerald-400", label: "New file" },
  deleted: { letter: "D", className: "text-red-400", label: "Deleted" },
  renamed: { letter: "R", className: "text-sky-400", label: "Renamed" },
  conflicted: { letter: "!", className: "text-red-400", label: "Conflict" },
};

/** Working-tree changes of a project: per-file diffs, commit, and push or open a pull request. */
export function ChangesPanel({
  projectId,
  threadId,
  agentRunning,
  onClose,
  onCount,
  defaultTitle,
}: {
  projectId: string;
  /** Set for threads with their own worktree: Git commands run there. */
  threadId?: string;
  agentRunning: boolean;
  onClose: () => void;
  onCount?: (n: number) => void;
  /** Suggested pull request title (the thread's). */
  defaultTitle?: string;
}) {
  const macInset = useMacInset();
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState(() =>
    defaultTitle && defaultTitle !== "New thread" ? defaultTitle : "",
  );
  const editedMessage = useRef(false);
  const [committing, setCommitting] = useState(false);
  /** Bumped on every refresh so open diffs reload too (contents change without the status letters changing). */
  const [version, setVersion] = useState(0);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const s = await request<GitStatus>({ type: "git.status", projectId, threadId });
      if (mine !== seq.current) return; // a newer refresh won
      setStatus(s);
      setVersion((v) => v + 1);
      setError(null);
      onCount?.(s.files.length);
      // Forget selections for files that are no longer changed.
      setExcluded((prev) => new Set([...prev].filter((p) => s.files.some((f) => f.path === p))));
      setOpen((o) => (o && s.files.some((f) => f.path === o) ? o : null));
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [projectId, threadId, onCount]);

  // Refresh on open, whenever the agent finishes, and when the window regains focus.
  useEffect(() => {
    if (!agentRunning) void refresh();
  }, [agentRunning, refresh]);

  // ⌘⇧↩ opened Changes on a non-repo folder — clear the pending ship flag.
  useEffect(() => {
    if (!status || status.isRepo) return;
    if (!takeShipNow()) return;
    showToast("Ship needs a git repository");
  }, [status]);
  useEffect(() => {
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  const files = status?.files ?? [];
  const merging = !!status?.merging;
  // Git can't commit part of a merge, so every file goes in while merging.
  const chosen = merging ? files : files.filter((f) => !excluded.has(f.path));
  const conflicts = files.filter((f) => f.kind === "conflicted").length;
  const canCommit =
    !!message.trim() &&
    chosen.length > 0 &&
    !committing &&
    !agentRunning &&
    (merging || conflicts === 0);
  const wt = status?.worktree ?? null;
  const [busy, setBusy] = useState<null | "merge" | "update" | "abort">(null);

  // Prefill until the user edits (thread title, merge, or a short file summary).
  const fileKey = files.map((f) => `${f.kind}:${f.path}`).join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: refill the suggestion when the changed files change
  useEffect(() => {
    if (editedMessage.current || !status) return;
    const next = suggestCommitMessage(
      defaultTitle,
      status.files,
      merging && wt?.base && wt.branch ? { base: wt.base, branch: wt.branch } : null,
    );
    if (next) setMessage(next);
  }, [defaultTitle, fileKey, merging, status, wt?.base, wt?.branch]);

  const gitAction = async (kind: "merge" | "update" | "abort") => {
    if (!threadId && kind !== "abort") return;
    if (
      kind === "merge" &&
      !(await confirmAction({
        title: `Merge into ${wt?.base}?`,
        description: `${wt?.ahead} commit${wt?.ahead === 1 ? "" : "s"} from ${wt?.branch} are merged into ${wt?.base} in your project folder.`,
        confirmLabel: "Merge",
      }))
    )
      return;
    if (
      kind === "abort" &&
      !(await confirmAction({
        title: "Abort the merge?",
        description: "Changes from the merge are discarded.",
        confirmLabel: "Abort merge",
        destructive: true,
      }))
    )
      return;
    setBusy(kind);
    try {
      if (kind === "merge") {
        const r = await request<GitMergeResult>({
          type: "git.mergeIntoBase",
          threadId: threadId as string,
        });
        showToast(
          `Merged ${r.commits} commit${r.commits === 1 ? "" : "s"} into ${r.into} (${r.sha}).`,
          "info",
        );
      } else if (kind === "update") {
        const r = await request<GitUpdateResult>({
          type: "git.updateFromBase",
          threadId: threadId as string,
        });
        showToast(
          r.conflicts.length
            ? `Brought in ${r.from}, with conflicts in ${r.conflicts.length} file${r.conflicts.length === 1 ? "" : "s"}. Fix them, then commit.`
            : `Brought in ${r.commits} commit${r.commits === 1 ? "" : "s"} from ${r.from}.`,
          r.conflicts.length ? "error" : "info",
        );
      } else {
        await request({ type: "git.abortMerge", projectId, threadId });
        editedMessage.current = false;
        setMessage("");
        showToast("Merge aborted.", "info");
      }
    } catch (e) {
      showToast((e as Error).message);
    }
    setBusy(null);
    void refresh();
  };

  const commit = async () => {
    if (!canCommit) return;
    setCommitting(true);
    try {
      // Empty list = everything; send explicit paths when the user unchecked some.
      const paths = chosen.length === files.length ? [] : chosen.map((f) => f.path);
      const r = await request<GitCommitResult>({
        type: "git.commit",
        projectId,
        threadId,
        message,
        paths,
      });
      editedMessage.current = false;
      setMessage("");
      showToast(`Committed ${r.sha}: ${r.summary}`, "info");
    } catch (e) {
      showToast((e as Error).message);
    }
    setCommitting(false);
    void refresh();
  };

  const toggle = (path: string) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <aside className="flex shrink-0 flex-col border-l bg-sidebar max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full max-md:border-l-0 md:w-[26rem] md:max-w-[45%]">
      <div
        className={cn(
          "titlebar flex h-[52px] shrink-0 items-center gap-2 border-b px-3",
          macInset && "titlebar-mac-inset",
        )}
      >
        <span className="text-sm font-medium">Changes</span>
        {status?.isRepo && (
          <span className="flex min-w-0 items-center gap-1 truncate font-mono text-xs text-muted-foreground">
            <GitBranch size={12} className="shrink-0" />
            {status.detached ? "detached HEAD" : (status.branch ?? "")}
            {status.ahead > 0 && (
              <span
                className="flex items-center text-muted-foreground"
                title={`${status.ahead} commits not pushed`}
              >
                <ArrowUp size={11} />
                {status.ahead}
              </span>
            )}
            {status.behind > 0 && (
              <span
                className="flex items-center text-muted-foreground"
                title={`${status.behind} commits to pull`}
              >
                <ArrowDown size={11} />
                {status.behind}
              </span>
            )}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          <IconButton
            label="Preview"
            onClick={() => {
              void request<BrowserPreviewResult>({
                type: "browser.preview",
                threadId,
              })
                .then((r) =>
                  showToast(r.opened ? `Opened ${r.url}` : `Preview ready · ${r.url}`, "info"),
                )
                .catch((e) => showToast((e as Error).message));
            }}
            className="text-muted-foreground"
          >
            <Globe />
          </IconButton>
          <IconButton
            label="Refresh"
            onClick={() => void refresh()}
            className="text-muted-foreground"
          >
            {loading ? <Spinner /> : <RefreshCw />}
          </IconButton>
          <IconButton label="Close" onClick={onClose} className="text-muted-foreground">
            <X />
          </IconButton>
        </span>
      </div>

      {wt && (
        <div className="space-y-2 border-b border-border px-3 py-2.5 text-xs">
          {wt.base ? (
            <p className="text-muted-foreground">
              {wt.ahead === 0 ? (
                <>
                  Nothing to merge into <b className="font-medium text-foreground">{wt.base}</b>
                </>
              ) : (
                <>
                  <b className="font-medium text-foreground">{wt.ahead}</b> commit
                  {wt.ahead === 1 ? "" : "s"} to merge into{" "}
                  <b className="font-medium text-foreground">{wt.base}</b>
                </>
              )}
              {wt.behind > 0 && (
                <>
                  {" · "}
                  {wt.behind} new on {wt.base}
                </>
              )}
            </p>
          ) : (
            <p className="text-muted-foreground">
              The branch this thread started from is gone, so there's nothing to merge into.
            </p>
          )}
          {wt.base && (
            <div className="flex gap-2">
              <ActionButton
                icon={<GitMerge size={13} />}
                label={`Merge into ${wt.base}`}
                busy={busy === "merge"}
                disabled={!!busy || wt.ahead === 0 || agentRunning || merging || files.length > 0}
                why={
                  agentRunning
                    ? "Available when the agent finishes"
                    : merging
                      ? "Finish or abort the merge first"
                      : files.length
                        ? "Commit this thread's changes first"
                        : wt.ahead === 0
                          ? "No commits to merge yet"
                          : `Merge ${wt.branch} into ${wt.base} in the project folder`
                }
                onClick={() => void gitAction("merge")}
                primary
              />
              <ActionButton
                icon={<GitPullRequestArrow size={13} />}
                label={`Update from ${wt.base}`}
                busy={busy === "update"}
                disabled={!!busy || wt.behind === 0 || agentRunning || merging || files.length > 0}
                why={
                  wt.behind === 0
                    ? `Already has everything from ${wt.base}`
                    : files.length
                      ? "Commit this thread's changes first"
                      : `Bring the ${wt.behind} new commit${wt.behind === 1 ? "" : "s"} from ${wt.base} into this thread`
                }
                onClick={() => void gitAction("update")}
              />
            </div>
          )}
        </div>
      )}

      {merging && (
        <div className="flex items-start gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <p className="flex-1">
            {conflicts > 0
              ? `Merge in progress with ${conflicts} conflicted file${conflicts === 1 ? "" : "s"}. Ask the agent to fix the conflict markers, then commit.`
              : "Merge in progress. Commit to finish it."}
          </p>
          <Button
            variant="outline"
            size="xs"
            disabled={!!busy || agentRunning}
            onClick={() => void gitAction("abort")}
            className="shrink-0 border-amber-500/40"
          >
            {busy === "abort" && <Spinner />} Abort merge
          </Button>
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1">
        {error ? (
          <p className="p-4 text-sm text-destructive">{error}</p>
        ) : !status ? (
          <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
            <Spinner /> Loading…
          </p>
        ) : !status.isRepo ? (
          <p className="p-4 text-sm text-muted-foreground">
            Couldn't set up Git in this project folder.
          </p>
        ) : files.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">
            No changes. The working tree is clean.
          </p>
        ) : (
          <ul className="py-1">
            {files.map((f) => (
              <FileRow
                key={f.path}
                projectId={projectId}
                threadId={threadId}
                file={f}
                version={version}
                checked={merging || !excluded.has(f.path)}
                lockChecked={merging}
                open={open === f.path}
                onToggle={() => toggle(f.path)}
                onOpen={() => setOpen((o) => (o === f.path ? null : f.path))}
              />
            ))}
          </ul>
        )}
      </ScrollArea>

      {status?.isRepo && (
        <GitHubSection
          projectId={projectId}
          threadId={threadId}
          status={status}
          version={version}
          agentRunning={agentRunning}
          defaultTitle={defaultTitle ?? ""}
          ship={{
            hasPending: files.length > 0,
            canCommit,
            commitMessage: message,
            commitPaths: chosen.length === files.length ? [] : chosen.map((f) => f.path),
          }}
          onShipped={() => {
            editedMessage.current = false;
            setMessage("");
          }}
          onChanged={() => void refresh()}
        />
      )}

      {status?.isRepo && files.length > 0 && (
        <div className="space-y-2 border-t border-border p-3">
          {conflicts > 0 && !merging && (
            <p className="text-xs text-destructive">
              Resolve the merge conflicts before committing.
            </p>
          )}
          {agentRunning && (
            <p className="text-xs text-muted-foreground">
              Commit is available when the agent finishes.
            </p>
          )}
          <Textarea
            value={message}
            onChange={(e) => {
              editedMessage.current = true;
              setMessage(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void commit();
              }
            }}
            rows={2}
            placeholder="Commit message"
            className="min-h-0 resize-none"
          />
          <Button disabled={!canCommit} onClick={() => void commit()} className="w-full">
            {committing ? <Spinner /> : <GitCommitHorizontal />}
            {merging
              ? "Commit merge"
              : chosen.length === 1
                ? "Commit 1 file"
                : chosen.length === files.length
                  ? `Commit all ${chosen.length} files`
                  : `Commit ${chosen.length} files`}
          </Button>
          <p className="text-center text-2xs text-muted-foreground/70">
            Commit only here, or use Ship below to push and open a pull request.
          </p>
        </div>
      )}
    </aside>
  );
}

function FileRow(props: {
  projectId: string;
  threadId?: string;
  file: GitFile;
  version: number;
  checked: boolean;
  /** Checkbox can't be changed (during a merge everything is committed). */
  lockChecked?: boolean;
  open: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const { projectId, threadId, file, version, checked, lockChecked, open, onToggle, onOpen } =
    props;
  const [diff, setDiff] = useState<GitDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const k = KIND[file.kind];

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` intentionally re-fetches the diff after each refresh
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setDiff(null);
    setError(null);
    request<GitDiff>({ type: "git.diff", projectId, threadId, path: file.path })
      .then((d) => !cancelled && setDiff(d))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [open, projectId, threadId, file.path, version]);

  const slash = file.path.lastIndexOf("/");
  return (
    <li>
      <div className="group flex h-7 items-center gap-2 px-3 text-[13px] hover:bg-sidebar-accent/60">
        <Checkbox
          checked={checked}
          disabled={lockChecked}
          onCheckedChange={onToggle}
          aria-label={`Include ${file.path} in the commit`}
        />
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <ChevronRight
            size={12}
            className={cn("shrink-0 text-muted-foreground/70 transition", open && "rotate-90")}
          />
          <span
            className="truncate text-foreground"
            title={file.origPath ? `${file.origPath} → ${file.path}` : file.path}
          >
            {file.path.slice(slash + 1)}
          </span>
          {slash > 0 && (
            <span className="truncate font-mono text-xs text-muted-foreground/70">
              {file.path.slice(0, slash)}
            </span>
          )}
        </button>
        <span
          title={k.label}
          className={`w-3 shrink-0 text-center font-mono text-xs ${k.className}`}
        >
          {k.letter}
        </span>
      </div>
      {open && (
        <div className="px-3 pb-2">
          {error ? (
            <p className="text-xs text-destructive">{error}</p>
          ) : !diff ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner className="size-3" /> Loading diff…
            </p>
          ) : diff.binary ? (
            <p className="text-xs text-muted-foreground">Binary file, no text diff.</p>
          ) : file.kind === "deleted" && !diff.diff ? (
            <p className="text-xs text-muted-foreground">File deleted.</p>
          ) : (
            <>
              <UnifiedDiff
                text={
                  diff.diff
                    .split("\n")
                    .filter(
                      (l) =>
                        !/^(diff --git|index |similarity|rename |new file|deleted file)/.test(l),
                    )
                    .join("\n") || "(empty file)"
                }
              />
              {diff.truncated && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Diff truncated (file too large).
                </p>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}
