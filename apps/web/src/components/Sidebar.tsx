import type { Thread } from "@loomcode/contracts";
import { FolderPlus, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { run } from "../lib/connection";
import { selectThread, useLoom } from "../store";
import { AddProject } from "./AddProject";

export function Sidebar() {
  const projects = useLoom((s) => s.projects);
  const threads = useLoom((s) => s.threads);
  const selected = useLoom((s) => s.selectedThreadId);
  const [adding, setAdding] = useState(false);

  const newThread = async (projectId: string) => {
    const t = await run<Thread>({ type: "thread.create", projectId });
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
                    <span className="truncate">{t.title}</span>
                  </button>
                  <button
                    type="button"
                    title="Delete thread"
                    onClick={() =>
                      confirm(`Delete "${t.title}"?`) &&
                      run({ type: "thread.delete", threadId: t.id })
                    }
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
    </aside>
  );
}
