import type { Project } from "@rigcode/contracts";
import { useState } from "react";
import { request } from "../lib/connection";
import { desktop } from "../lib/desktop";
import { createThread } from "../lib/providers";
import { get, selectThread, showToast } from "../store";
import { FolderAccess, isFolderAccessError } from "./setup/FolderAccess";

/** Adds a project by folder path and opens a first thread in it. */
export function AddProject({ autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  // A folder macOS won't let Rig read yet; the access guide retries it.
  const [blocked, setBlocked] = useState<string | null>(null);

  const opened = async (project: Project) => {
    setBlocked(null);
    const thread = await createThread(project.id, get().providers);
    if (thread) selectThread(thread.id);
    setPath("");
    onDone?.();
  };

  const add = async (folder: string) => {
    if (!folder.trim()) return;
    setBusy(true);
    try {
      await opened(await request<Project>({ type: "project.add", path: folder }));
    } catch (err) {
      if (isFolderAccessError(err)) setBlocked(folder);
      else showToast((err as Error).message);
    }
    setBusy(false);
  };

  const accessGuide = blocked && (
    <FolderAccess path={blocked} onAdded={opened} onCancel={() => setBlocked(null)} />
  );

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
        {accessGuide}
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
      {accessGuide}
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
