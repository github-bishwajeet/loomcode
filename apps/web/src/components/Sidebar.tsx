import { Bot, FolderPlus, GitBranch, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { run } from "../lib/connection";
import { createThread, PROVIDER_BADGE } from "../lib/providers";
import { selectThread, set, showToast, useLoom } from "../store";
import { AddProject } from "./AddProject";

export function Sidebar() {
  const projects = useLoom((s) => s.projects);
  const threads = useLoom((s) => s.threads);
  const selected = useLoom((s) => (s.view === "thread" ? s.selectedThreadId : null));
  const view = useLoom((s) => s.view);
  const providers = useLoom((s) => s.providers);
  const notReady = providers.filter((p) => p.supported && !p.ready).length;
  const [adding, setAdding] = useState(false);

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
      <nav className="flex-1 overflow-y-auto px-2 pb-4">
        {sortedProjects.map((p) => {
          const list = Object.values(threads)
            .filter((t) => t.projectId === p.id)
            .sort((a, b) => b.updatedAt - a.updatedAt);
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
                <div
                  key={t.id}
                  className={`group flex items-center rounded-md ${selected === t.id ? "bg-neutral-800 text-neutral-100" : "text-neutral-300 hover:bg-neutral-800/60"}`}
                >
                  <button
                    type="button"
                    onClick={() => selectThread(t.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm"
                  >
                    <span
                      className={`size-1.5 shrink-0 rounded-full ${t.status === "running" ? "animate-pulse bg-emerald-400" : "bg-transparent"}`}
                    />
                    <span className="min-w-0 flex-1 truncate">{t.title}</span>
                    {t.worktree && (
                      <span
                        title={`Worktree: ${t.worktree.branch}`}
                        className="shrink-0 text-violet-300/80"
                      >
                        <GitBranch size={11} />
                      </span>
                    )}
                    <span
                      title={providers.find((p) => p.id === t.provider)?.name ?? t.provider}
                      className={`shrink-0 rounded px-1 py-px font-mono text-[9px] leading-tight ${PROVIDER_BADGE[t.provider].className}`}
                    >
                      {PROVIDER_BADGE[t.provider].short}
                    </span>
                  </button>
                  <button
                    type="button"
                    title="Delete thread"
                    onClick={async () => {
                      const extra = t.worktree
                        ? " Its worktree folder is removed if it has no uncommitted changes; the branch is kept."
                        : "";
                      if (!confirm(`Delete "${t.title}"?${extra}`)) return;
                      const r = await run<{ note: string | null }>({
                        type: "thread.delete",
                        threadId: t.id,
                      });
                      if (r?.note) showToast(r.note, "info");
                    }}
                    className="mr-1 rounded p-1 text-neutral-500 opacity-0 group-hover:opacity-100 hover:text-red-400"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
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
            </div>
          );
        })}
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
