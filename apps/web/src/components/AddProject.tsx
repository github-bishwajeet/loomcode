import type { Project } from "@loomcode/contracts";
import { useState } from "react";
import { run } from "../lib/connection";
import { desktop } from "../lib/desktop";
import { createThread } from "../lib/providers";
import { get, selectThread } from "../store";

/** Adds a project by folder path and opens a first thread in it. */
export function AddProject({ autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async (folder: string) => {
    if (!folder.trim()) return;
    setBusy(true);
    const project = await run<Project>({ type: "project.add", path: folder });
    if (project) {
      const thread = await createThread(project.id, get().providers);
      if (thread) selectThread(thread.id);
      setPath("");
      onDone?.();
    }
    setBusy(false);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void add(path);
  };

  const pick = async () => {
    const folder = await desktop?.pickFolder();
    if (folder) await add(folder);
  };

  if (desktop)
    return (
      <div className="space-y-2">
        <button
          type="button"
          // biome-ignore lint/a11y/noAutofocus: primary action on this screen
          autoFocus={autoFocus}
          disabled={busy}
          onClick={pick}
          className="w-full rounded-md bg-neutral-100 px-3 py-2 text-sm font-medium text-neutral-900 disabled:opacity-40"
        >
          Choose a project folder…
        </button>
        <form onSubmit={submit} className="flex gap-2">
          <input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="or paste a path: ~/code/my-app"
            className="min-w-0 flex-1 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1.5 font-mono text-xs outline-none focus:border-neutral-500"
          />
        </form>
      </div>
    );

  return (
    <form onSubmit={submit} className="flex gap-2">
      <input
        // biome-ignore lint/a11y/noAutofocus: focusing the only input is expected here
        autoFocus={autoFocus}
        value={path}
        onChange={(e) => setPath(e.target.value)}
        placeholder="~/code/my-app"
        className="min-w-0 flex-1 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1.5 font-mono text-sm outline-none focus:border-neutral-500"
      />
      <button
        type="submit"
        disabled={busy || !path.trim()}
        className="rounded-md bg-neutral-100 px-3 py-1.5 text-sm font-medium text-neutral-900 disabled:opacity-40"
      >
        Add
      </button>
    </form>
  );
}
