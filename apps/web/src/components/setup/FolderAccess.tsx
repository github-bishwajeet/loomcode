import type { Project } from "@rigcode/contracts";
import { FolderLock, Loader2 } from "lucide-react";
import { request } from "../../lib/connection";
import { desktop, type SettingsPane } from "../../lib/desktop";
import { showToast } from "../../store";
import { Modal, usePoll } from "./Modal";

export const isFolderAccessError = (err: unknown) =>
  (err as { code?: string } | null)?.code === "folder-access";

/**
 * Shown when macOS won't let Rig read a project folder. Explains how to allow it, opens the
 * right System Settings pane, and keeps retrying so the project opens as soon as access is on.
 */
export function FolderAccess({
  path,
  onAdded,
  onCancel,
}: {
  path: string;
  onAdded: (project: Project) => void;
  onCancel: () => void;
}) {
  usePoll(
    async () => {
      try {
        onAdded(await request<Project>({ type: "project.add", path }));
      } catch (err) {
        if (isFolderAccessError(err)) return;
        showToast((err as Error).message);
        onCancel();
      }
    },
    2000,
    true,
  );

  const openPane = async (pane: SettingsPane) => {
    if (!(await desktop?.openSettings?.(pane)))
      showToast("Open System Settings, then Privacy & Security.");
  };

  return (
    <Modal
      title="Allow Rig to open this folder"
      onClose={onCancel}
      width="max-w-lg"
      footer={
        <>
          <p className="flex flex-1 items-center gap-2 text-sm text-neutral-400">
            <Loader2 size={14} className="animate-spin" /> Waiting for access…
          </p>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md px-3 py-1.5 text-sm text-neutral-400 hover:text-neutral-200"
          >
            Cancel
          </button>
        </>
      }
    >
      <div className="p-6">
        <FolderLock size={28} className="mb-3 text-amber-400" />
        <h2 className="text-lg font-semibold text-neutral-100">Allow Rig to open this folder</h2>
        <p className="mt-1 text-sm text-neutral-400">
          macOS is blocking Rig from reading{" "}
          <code className="font-mono text-xs break-all text-neutral-200">{path}</code>. Folders in
          Desktop, Documents, Downloads, iCloud Drive and external drives need your OK first.
        </p>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-neutral-300">
          <li>Open Files &amp; Folders in System Settings.</li>
          <li>
            Find <b>Rig</b> and turn on the folder your project is in. If Rig isn't listed, use Full
            Disk Access instead and turn Rig on there.
          </li>
          <li>
            Come back here. Rig opens the project as soon as it can read it. If macOS offers to quit
            and reopen Rig, accept, then add the folder again.
          </li>
        </ol>
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => openPane("files-and-folders")}
            className="rounded-md bg-neutral-100 px-3 py-1.5 text-sm font-medium text-neutral-900"
          >
            Open Files &amp; Folders
          </button>
          <button
            type="button"
            onClick={() => openPane("full-disk-access")}
            className="rounded-md border border-neutral-700 px-3 py-1.5 text-sm text-neutral-200 hover:bg-neutral-800"
          >
            Open Full Disk Access
          </button>
        </div>
      </div>
    </Modal>
  );
}
