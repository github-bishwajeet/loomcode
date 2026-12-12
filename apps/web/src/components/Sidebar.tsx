import type { Thread, ThreadSearchHit } from "@loomcode/contracts";
import {
  Archive,
  ArchiveRestore,
  Bot,
  ChevronRight,
  FolderPlus,
  GitBranch,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { request, run } from "../lib/connection";
import { createThread, PROVIDER_BADGE } from "../lib/providers";
import { selectThread, set, showToast, useLoom } from "../store";
import { AddProject } from "./AddProject";
import { RenameInput } from "./RenameInput";

export function Sidebar() {
  const projects = useLoom((s) => s.projects);
  const threads = useLoom((s) => s.threads);
  const view = useLoom((s) => s.view);
  const providers = useLoom((s) => s.providers);
  const notReady = providers.filter((p) => p.supported && !p.ready).length;
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState<Record<string, boolean>>({});
  const searchRef = useRef<HTMLInputElement>(null);

  // ⌘K / Ctrl+K focuses search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const newThread = async (projectId: string) => {
    const t = await createThread(projectId, providers);
    if (t) selectThread(t.id);
  };

  const sortedProjects = Object.values(projects).sort((a, b) => a.createdAt - b.createdAt);

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-neutral-800 bg-neutral-900/50">
      <div className="titlebar titlebar-mac-inset flex items-center justify-between px-3 py-3">
        <div className="flex items-center gap-2 font-semibold text-neutral-100">
          <img src="/icon.svg" alt="" className="size-5" /> Loom
        </div>
        <button
          type="button"
          title="Add project"
          onClick={() => setAdding((v) => !v)}
          className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
        >
          {adding ? <X size={16} /> : <FolderPlus size={16} />}
        </button>
      </div>
      {adding && (
        <div className="px-3 pb-3">
          <AddProject autoFocus onDone={() => setAdding(false)} />
        </div>
      )}
      <div className="px-2 pb-2">
        <div className="flex items-center gap-1.5 rounded-md border border-neutral-800 bg-neutral-950/60 px-2 focus-within:border-neutral-600">
          <Search size={13} className="shrink-0 text-neutral-500" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Search threads"
            aria-label="Search threads"
            className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-neutral-600"
          />
          {query ? (
            <button
              type="button"
              title="Clear search"
              onClick={() => setQuery("")}
              className="text-neutral-500 hover:text-neutral-200"
            >
              <X size={13} />
            </button>
          ) : (
            <kbd className="font-sans text-[10px] text-neutral-600">⌘K</kbd>
          )}
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 pb-4">
        {query.trim() ? (
          <SearchResults query={query.trim()} onPick={() => setQuery("")} />
        ) : (
          sortedProjects.map((p) => {
            const all = Object.values(threads)
              .filter((t) => t.projectId === p.id)
              .sort((a, b) => b.updatedAt - a.updatedAt);
            const list = all.filter((t) => !t.archivedAt);
            const archived = all.filter((t) => t.archivedAt);
            const open = !!showArchived[p.id];
            return (
              <div key={p.id} className="mb-3">
                <div className="group flex items-center justify-between px-1 py-1">
                  <span
                    className="truncate text-xs font-medium tracking-wide text-neutral-500 uppercase"
                    title={p.path}
                  >
                    {p.name}
                  </span>
                  <span className="flex opacity-0 group-hover:opacity-100">
                    <button
                      type="button"
                      title="New thread"
                      onClick={() => newThread(p.id)}
                      className="rounded p-0.5 text-neutral-400 hover:text-neutral-100"
                    >
                      <Plus size={14} />
                    </button>
                    <button
                      type="button"
                      title="Remove project from Loom (files are not touched)"
                      onClick={() =>
                        confirm(
                          `Remove "${p.name}" and its threads from Loom? Your files are not touched.`,
                        ) && run({ type: "project.remove", projectId: p.id })
                      }
                      className="rounded p-0.5 text-neutral-500 hover:text-red-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </span>
                </div>
                {list.map((t) => (
                  <ThreadRow key={t.id} thread={t} />
                ))}
                {list.length === 0 && (
                  <button
                    type="button"
                    onClick={() => newThread(p.id)}
                    className="px-2 py-1 text-sm text-neutral-500 hover:text-neutral-300"
                  >
                    + New thread
                  </button>
                )}
                {archived.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowArchived((s) => ({ ...s, [p.id]: !open }))}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-neutral-500 hover:text-neutral-300"
                    >
                      <ChevronRight size={12} className={`transition ${open ? "rotate-90" : ""}`} />
                      Archived ({archived.length})
                    </button>
                    {open && archived.map((t) => <ThreadRow key={t.id} thread={t} />)}
                  </>
                )}
              </div>
            );
          })
        )}
      </nav>
      <div className="border-t border-neutral-800 p-2">
        <button
          type="button"
          onClick={() => set({ view: "agents" })}
          className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm ${view === "agents" ? "bg-neutral-800 text-neutral-100" : "text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-200"}`}
        >
          <Bot size={15} /> Agents
          {notReady > 0 && (
            <span
              className="ml-auto size-1.5 rounded-full bg-amber-400"
              title="An agent needs attention"
            />
          )}
        </button>
      </div>
    </aside>
  );
}

function ThreadRow({ thread: t }: { thread: Thread }) {
  const selected = useLoom((s) => s.view === "thread" && s.selectedThreadId === t.id);
  const providerName = useLoom((s) => s.providers.find((p) => p.id === t.provider)?.name);
  const [editing, setEditing] = useState(false);
  const archived = !!t.archivedAt;

  const remove = async () => {
    const extra = t.worktree
      ? " Its worktree folder is removed if it has no uncommitted changes; the branch is kept."
      : "";
    if (!confirm(`Delete "${t.title}"?${extra}`)) return;
    const r = await run<{ note: string | null }>({ type: "thread.delete", threadId: t.id });
    if (r?.note) showToast(r.note, "info");
  };

  return (
    <div
      className={`group flex items-center rounded-md ${selected ? "bg-neutral-800 text-neutral-100" : "text-neutral-300 hover:bg-neutral-800/60"} ${archived ? "opacity-60" : ""}`}
    >
      {editing ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1">
          <span className="size-1.5 shrink-0" />
          <RenameInput thread={t} onDone={() => setEditing(false)} className="flex-1 text-sm" />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => selectThread(t.id)}
          onDoubleClick={() => setEditing(true)}
          title="Double-click to rename"
          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm"
        >
          <span
            className={`size-1.5 shrink-0 rounded-full ${t.status === "running" ? "animate-pulse bg-emerald-400" : "bg-transparent"}`}
          />
          <span className="min-w-0 flex-1 truncate">{t.title}</span>
          {t.worktree && (
            <span title={`Worktree: ${t.worktree.branch}`} className="shrink-0 text-violet-300/80">
              <GitBranch size={11} />
            </span>
          )}
          <span
            title={providerName ?? t.provider}
            className={`shrink-0 rounded px-1 py-px font-mono text-[9px] leading-tight ${PROVIDER_BADGE[t.provider].className}`}
          >
            {PROVIDER_BADGE[t.provider].short}
          </span>
        </button>
      )}
      {!editing && (
        <span className="mr-1 flex opacity-0 group-hover:opacity-100">
          <button
            type="button"
            title={
              archived
                ? "Unarchive"
                : t.status === "running"
                  ? "Stop the agent to archive"
                  : "Archive"
            }
            disabled={!archived && t.status === "running"}
            onClick={() =>
              void run({ type: "thread.setArchived", threadId: t.id, archived: !archived })
            }
            className="rounded p-1 text-neutral-500 hover:text-neutral-200 disabled:opacity-40"
          >
            {archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
          </button>
          <button
            type="button"
            title="Delete thread"
            onClick={() => void remove()}
            className="rounded p-1 text-neutral-500 hover:text-red-400"
          >
            <Trash2 size={13} />
          </button>
        </span>
      )}
    </div>
  );
}

/** Title matches (instant) followed by message matches from the server (debounced). */
function SearchResults({ query, onPick }: { query: string; onPick: () => void }) {
  const threads = useLoom((s) => s.threads);
  const projects = useLoom((s) => s.projects);
  const [hits, setHits] = useState<ThreadSearchHit[] | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setHits(null);
    const timer = setTimeout(() => {
      request<ThreadSearchHit[]>({ type: "thread.search", query: query.slice(0, 200) })
        .then((h) => mine === seq.current && setHits(h))
        .catch(() => mine === seq.current && setHits([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [query]);

  const rows = useMemo(() => {
    const q = query.toLowerCase();
    const byTitle = Object.values(threads)
      .filter((t) => t.title.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((t) => ({ thread: t, hit: undefined as ThreadSearchHit | undefined }));
    const seen = new Set(byTitle.map((r) => r.thread.id));
    const byText = (hits ?? []).flatMap((h) => {
      const t = threads[h.threadId];
      if (!t) return [];
      // A title match also shows where the text matched.
      if (seen.has(t.id)) {
        const row = byTitle.find((r) => r.thread.id === t.id);
        if (row) row.hit = h;
        return [];
      }
      return [{ thread: t, hit: h as ThreadSearchHit | undefined }];
    });
    return [...byTitle, ...byText];
  }, [threads, hits, query]);

  if (!rows.length)
    return (
      <p className="px-2 py-3 text-sm text-neutral-500">
        {hits === null ? "Searching…" : `No threads match "${query}".`}
      </p>
    );
  return (
    <ul className="space-y-0.5">
      {rows.map(({ thread: t, hit }) => (
        <li key={t.id}>
          <button
            type="button"
            onClick={() => {
              selectThread(t.id, hit?.seq);
              onPick();
            }}
            className="w-full rounded-md px-2 py-1.5 text-left hover:bg-neutral-800/60"
          >
            <span className="flex items-center gap-2 text-sm text-neutral-200">
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              {t.archivedAt && (
                <span className="shrink-0 text-[10px] text-neutral-500">Archived</span>
              )}
            </span>
            <span className="block truncate text-xs text-neutral-500">
              {projects[t.projectId]?.name}
              {hit && <> · {hit.snippet}</>}
            </span>
          </button>
        </li>
      ))}
      {hits === null && <li className="px-2 py-1 text-xs text-neutral-600">Searching messages…</li>}
    </ul>
  );
}
