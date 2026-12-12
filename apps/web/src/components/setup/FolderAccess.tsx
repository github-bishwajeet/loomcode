import type { Project } from "@rigcode/contracts";
import { FolderLock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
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
      width="sm:max-w-lg"
      footer={
        <>
          <p className="flex flex-1 items-center gap-2 text-xs text-muted-foreground">
            <Spinner /> Waiting for access…
          </p>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </>
      }
    >
      <div className="p-6">
        <FolderLock size={28} className="mb-3 text-amber-400" />
        <h2 className="text-lg font-semibold text-foreground">Allow Rig to open this folder</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
          macOS is blocking Rig from reading{" "}
          <code className="font-mono text-xs break-all text-foreground">{path}</code>. Folders in
          Desktop, Documents, Downloads, iCloud Drive and external drives need your OK first.
        </p>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-[13px] text-foreground/80">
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
          <Button onClick={() => openPane("files-and-folders")}>Open Files &amp; Folders</Button>
          <Button variant="outline" onClick={() => openPane("full-disk-access")}>
            Open Full Disk Access
          </Button>
        </div>
      </div>
    </Modal>
  );
}
