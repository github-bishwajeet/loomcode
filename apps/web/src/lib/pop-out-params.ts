import { get, selectThread, set } from "../store";

/** Query params used by detached desktop windows (`apps/desktop` IPC). */
export type PopOutParams = {
  popout: boolean;
  threadId: string | null;
  groupId: string | null;
};

/** Read `?popout=1&threadId=&groupId=` from the current URL (once per load). */
export function readPopOutParams(): PopOutParams {
  try {
    const q = new URLSearchParams(window.location.search);
    const threadId = q.get("threadId")?.trim() || null;
    const groupId = q.get("groupId")?.trim() || null;
    return {
      popout: q.get("popout") === "1" || Boolean(threadId || groupId),
      threadId,
      groupId,
    };
  } catch {
    return { popout: false, threadId: null, groupId: null };
  }
}

const bootParams = typeof window !== "undefined" ? readPopOutParams() : null;

/** True when this renderer was opened as a detached thread/group window. */
export function isPopOutWindow(): boolean {
  return Boolean(bootParams?.popout);
}

export function bootPopOutParams(): PopOutParams | null {
  return bootParams;
}

/**
 * Apply deep-link selection after the workspace snapshot lands.
 * Returns true when a selection was applied (or already matches).
 */
export function applyPopOutSelection(
  params: PopOutParams = bootParams ?? readPopOutParams(),
): boolean {
  if (!params.popout && !params.threadId && !params.groupId) return false;
  const { threads, threadGroups } = get();

  if (params.groupId) {
    const group = threadGroups.find((g) => g.id === params.groupId);
    if (group) set({ selectedGroupId: group.id });
  }

  if (params.threadId && threads[params.threadId]) {
    selectThread(params.threadId);
    return true;
  }

  if (params.groupId) {
    const group = threadGroups.find((g) => g.id === params.groupId);
    if (!group) return false;
    const current = get().selectedThreadId;
    if (current && group.threadIds.includes(current) && threads[current]) return true;
    const first = group.threadIds.find((id) => threads[id] && !threads[id]!.archivedAt);
    if (first) {
      selectThread(first);
      return true;
    }
  }
  return false;
}
