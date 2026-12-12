import type { GitCommitResult, GitDiff, GitFile, GitStatus } from "@loomcode/contracts";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "../lib/connection";
import { showToast } from "../store";
import { UnifiedDiff } from "./Diff";

const KIND: Record<GitFile["kind"], { letter: string; className: string; label: string }> = {
  modified: { letter: "M", className: "text-amber-400", label: "Modified" },
  added: { letter: "A", className: "text-emerald-400", label: "Added" },
  untracked: { letter: "U", className: "text-emerald-400", label: "New file" },
  deleted: { letter: "D", className: "text-red-400", label: "Deleted" },
  renamed: { letter: "R", className: "text-sky-400", label: "Renamed" },
  conflicted: { letter: "!", className: "text-red-400", label: "Conflict" },
};

/** Working-tree changes of a project, with per-file diffs and commit. Never pushes. */
export function ChangesPanel({
  projectId,
  threadId,
  agentRunning,
  onClose,
  onCount,
}: {
  projectId: string;
  /** Set for threads with their own worktree: Git commands run there. */
  threadId?: string;
  agentRunning: boolean;
  onClose: () => void;
  onCount?: (n: number) => void;
}) {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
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
  useEffect(() => {
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  const files = status?.files ?? [];
  const chosen = files.filter((f) => !excluded.has(f.path));
  const conflicts = files.some((f) => f.kind === "conflicted");
  const canCommit =
    !!message.trim() && chosen.length > 0 && !committing && !agentRunning && !conflicts;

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
    <aside className="flex w-[26rem] max-w-[45%] shrink-0 flex-col border-l border-neutral-800 bg-neutral-900/40">
      <div className="titlebar flex items-center gap-2 border-b border-neutral-800 px-3 py-2.5">
        <span className="text-sm font-medium text-neutral-200">Changes</span>
        {status?.isRepo && (
          <span className="flex min-w-0 items-center gap-1 truncate font-mono text-xs text-neutral-500">
            <GitBranch size={12} className="shrink-0" />
            {status.detached ? "detached HEAD" : (status.branch ?? "")}
            {status.ahead > 0 && (
              <span
                className="flex items-center text-neutral-400"
                title={`${status.ahead} commits not pushed`}
              >
                <ArrowUp size={11} />
                {status.ahead}
              </span>
            )}
            {status.behind > 0 && (
              <span
                className="flex items-center text-neutral-400"
                title={`${status.behind} commits to pull`}
              >
                <ArrowDown size={11} />
                {status.behind}
              </span>
            )}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          <button
            type="button"
            title="Refresh"
            onClick={() => void refresh()}
            className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          </button>
          <button
            type="button"
            title="Close"
            onClick={onClose}
            className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
          >
            <X size={14} />
          </button>
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <p className="p-4 text-sm text-red-300">{error}</p>
        ) : !status ? (
          <p className="p-4 text-sm text-neutral-500">Loading…</p>
        ) : !status.isRepo ? (
          <p className="p-4 text-sm text-neutral-500">
            This project isn't a Git repository. Run{" "}
            <code className="text-neutral-300">git init</code> in it to track changes here.
          </p>
        ) : files.length === 0 ? (
          <p className="p-4 text-sm text-neutral-500">No changes. The working tree is clean.</p>
        ) : (
          <ul className="py-1">
            {files.map((f) => (
              <FileRow
                key={f.path}
                projectId={projectId}
                threadId={threadId}
                file={f}
                version={version}
                checked={!excluded.has(f.path)}
                open={open === f.path}
                onToggle={() => toggle(f.path)}
                onOpen={() => setOpen((o) => (o === f.path ? null : f.path))}
              />
            ))}
          </ul>
        )}
      </div>

      {status?.isRepo && files.length > 0 && (
        <div className="space-y-2 border-t border-neutral-800 p-3">
          {conflicts && (
            <p className="text-xs text-red-300">Resolve the merge conflicts before committing.</p>
          )}
          {agentRunning && (
            <p className="text-xs text-neutral-500">Commit is available when the agent finishes.</p>
          )}
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void commit();
              }
            }}
            rows={2}
            placeholder="Commit message"
            className="w-full resize-none rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-sm outline-none placeholder:text-neutral-600 focus:border-neutral-500"
          />
          <button
            type="button"
            disabled={!canCommit}
            onClick={() => void commit()}
            className="flex w-full items-center justify-center gap-1.5 rounded-md bg-neutral-100 px-3 py-1.5 text-sm font-medium text-neutral-900 disabled:opacity-40"
          >
            {committing ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <GitCommitHorizontal size={14} />
            )}
            {chosen.length === 1
              ? "Commit 1 file"
              : chosen.length === files.length
                ? `Commit all ${chosen.length} files`
                : `Commit ${chosen.length} files`}
          </button>
          <p className="text-center text-[11px] text-neutral-600">
            Commits locally. Loom never pushes.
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
  open: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const { projectId, threadId, file, version, checked, open, onToggle, onOpen } = props;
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
      <div className="group flex items-center gap-2 px-3 py-1 text-sm hover:bg-neutral-800/50">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          aria-label={`Include ${file.path} in the commit`}
          className="accent-neutral-300"
        />
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <ChevronRight
            size={12}
            className={`shrink-0 text-neutral-600 transition ${open ? "rotate-90" : ""}`}
          />
          <span
            className="truncate text-neutral-200"
            title={file.origPath ? `${file.origPath} → ${file.path}` : file.path}
          >
            {file.path.slice(slash + 1)}
          </span>
          {slash > 0 && (
            <span className="truncate font-mono text-xs text-neutral-600">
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
            <p className="text-xs text-red-300">{error}</p>
          ) : !diff ? (
            <p className="text-xs text-neutral-500">Loading diff…</p>
          ) : diff.binary ? (
            <p className="text-xs text-neutral-500">Binary file, no text diff.</p>
          ) : file.kind === "deleted" && !diff.diff ? (
            <p className="text-xs text-neutral-500">File deleted.</p>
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
                <p className="mt-1 text-xs text-neutral-500">Diff truncated (file too large).</p>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}
