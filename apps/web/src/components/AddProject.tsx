import type { Project } from "@rigcode/contracts";
import { FolderOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { request } from "../lib/connection";
import { desktop } from "../lib/desktop";
import { createThread } from "../lib/providers";
import { get, selectThread, showToast } from "../store";
import { FolderAccess, isFolderAccessError } from "./setup/FolderAccess";

/** Shorten home for toasts: /Users/jeet/Documents/x → ~/Documents/x */
function friendlyPath(path: string): string {
  return path.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

/** Adds a project by folder path and opens a first thread in it. */
export function AddProject({ autoFocus, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  // A folder macOS won't let Rig read yet; the access guide retries it.
  const [blocked, setBlocked] = useState<string | null>(null);
  const pickRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // Stay mounted under the sidebar reveal animation — focus when the panel opens.
  useEffect(() => {
    if (!autoFocus) return;
    const el = desktop ? pickRef.current : nameRef.current;
    const id = window.setTimeout(() => el?.focus(), 40);
    return () => window.clearTimeout(id);
  }, [autoFocus]);

  const opened = async (project: Project, kind: "created" | "added" = "added") => {
    setBlocked(null);
    showToast(
      kind === "created"
        ? `Created ${friendlyPath(project.path)}`
        : `Added ${friendlyPath(project.path)}`,
      "info",
    );
    const thread = await createThread(project.id, get().providers);
    if (thread) selectThread(thread.id);
    setName("");
    onDone?.();
  };

  const add = async (folder: string, create = false) => {
    if (!folder.trim()) return;
    setBusy(true);
    try {
      const project = await request<Project>({
        type: "project.add",
        path: folder,
        ...(create ? { create } : {}),
      });
      await opened(project, create ? "created" : "added");
    } catch (err) {
      if (isFolderAccessError(err)) setBlocked(folder);
      else showToast((err as Error).message);
    }
    setBusy(false);
  };

  const accessGuide = blocked && (
    <FolderAccess
      path={blocked}
      onAdded={(p) => void opened(p)}
      onCancel={() => setBlocked(null)}
    />
  );

  /** Browser has no native picker — create ~/Documents/<name> instead. */
  const submitCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const folder = name.trim().replace(/[/\\]/g, "-");
    if (!folder) return;
    void add(`~/Documents/${folder}`, true);
  };

  const pick = async () => {
    const folder = await desktop?.pickFolder();
    if (folder) await add(folder);
  };

  if (desktop)
    return (
      <div className="space-y-2">
        {accessGuide}
        <Button ref={pickRef} disabled={busy} onClick={pick} className="w-full">
          {busy ? <Spinner /> : <FolderOpen />} Choose a project folder…
        </Button>
      </div>
    );

  return (
    <div className="space-y-2">
      {accessGuide}
      <form onSubmit={submitCreate} className="space-y-2">
        <p className="text-2xs text-muted-foreground">
          Creates a new folder in Documents. Localhost has no folder picker.
        </p>
        <div className="flex gap-2">
          <Input
            ref={nameRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="my-app"
            aria-label="New folder name"
          />
          <Button type="submit" disabled={busy || !name.trim()}>
            {busy ? <Spinner /> : null}
            Create
          </Button>
        </div>
      </form>
    </div>
  );
}
