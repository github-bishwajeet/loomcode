import type { Project } from "@rigcode/contracts";
import { FolderOpen } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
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
        <Button autoFocus={autoFocus} disabled={busy} onClick={pick} className="w-full">
          {busy ? <Spinner /> : <FolderOpen />} Choose a project folder…
        </Button>
        <form onSubmit={submit}>
          <Input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="or paste a path: ~/code/my-app"
            aria-label="Project folder path"
            className="font-mono text-xs"
          />
        </form>
      </div>
    );

  return (
    <form onSubmit={submit} className="flex gap-2">
      {accessGuide}
      <Input
        autoFocus={autoFocus}
        value={path}
        onChange={(e) => setPath(e.target.value)}
        placeholder="~/code/my-app"
        aria-label="Project folder path"
        className="font-mono"
      />
      <Button type="submit" disabled={busy || !path.trim()}>
        {busy && <Spinner />} Add
      </Button>
    </form>
  );
}
