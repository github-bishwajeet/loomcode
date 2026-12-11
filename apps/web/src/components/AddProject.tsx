import type { Project, Thread } from "@loomcode/contracts";
import { useState } from "react";
import { run } from "../lib/connection";
import { selectThread } from "../store";

/** Adds a project by folder path and opens a first thread in it. */
export function AddProject({ autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!path.trim()) return;
    setBusy(true);
    const project = await run<Project>({ type: "project.add", path });
    if (project) {
      const thread = await run<Thread>({ type: "thread.create", projectId: project.id });
      if (thread) selectThread(thread.id);
      setPath("");
      onDone?.();
    }
    setBusy(false);
  };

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
