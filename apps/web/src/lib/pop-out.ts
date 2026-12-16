import type { ThreadPopOutResult } from "@rigcode/contracts";
import { run } from "./connection";
import { desktop } from "./desktop";
import { bootPopOutParams, isPopOutWindow } from "./pop-out-params";
import { set, showToast } from "../store";

export {
  applyPopOutSelection,
  bootPopOutParams,
  isPopOutWindow,
  readPopOutParams,
  type PopOutParams,
} from "./pop-out-params";

/** Clear the group's `poppedOut` flag when a detached window closes. */
export function installPopOutDockOnClose(): () => void {
  const params = bootPopOutParams();
  if (!params?.popout || !params.groupId) return () => {};
  const groupId = params.groupId;
  const clear = () => {
    void run({ type: "threadGroups.update", id: groupId, poppedOut: false });
  };
  window.addEventListener("pagehide", clear);
  return () => window.removeEventListener("pagehide", clear);
}

/**
 * Record pop-out intent on the server, then open a detached BrowserWindow on desktop.
 * Soft-fails in the browser with a "Desktop only" toast.
 */
export async function popOutThread(opts: {
  threadId?: string;
  groupId?: string;
}): Promise<boolean> {
  const threadId = opts.threadId?.trim() || undefined;
  const groupId = opts.groupId?.trim() || undefined;
  if (!threadId && !groupId) return false;

  if (!desktop?.popOut) {
    showToast("Desktop only", "info");
    return false;
  }

  // Avoid recording pop-out from an already-detached window.
  if (isPopOutWindow()) {
    showToast("Already in a pop-out window", "info");
    return false;
  }

  const recorded = await run<ThreadPopOutResult>({
    type: "thread.popOut",
    threadId,
    groupId,
  });
  if (!recorded) return false;

  if (recorded.group) {
    set((s) => ({
      threadGroups: s.threadGroups.map((g) =>
        g.id === recorded.group!.id ? recorded.group! : g,
      ),
    }));
  }

  try {
    const result = await desktop.popOut({
      threadId: recorded.threadId ?? undefined,
      groupId: recorded.groupId ?? undefined,
    });
    if (!result.ok) {
      showToast(result.error ?? "Couldn't open a pop-out window");
      return false;
    }
    return true;
  } catch (err) {
    showToast((err as Error).message || "Couldn't open a pop-out window");
    return false;
  }
}
