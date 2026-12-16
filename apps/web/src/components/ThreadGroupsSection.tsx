import type { ThreadGroup, ThreadGroupMutationResult } from "@rigcode/contracts";
import { Layers, PanelTopOpen, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { request, run } from "../lib/connection";
import { desktop } from "../lib/desktop";
import { popOutThread } from "../lib/pop-out";
import { get, selectThread, set, showToast, useRig } from "../store";
import { confirmAction } from "./confirm";

/** Compact sidebar block: list / create / delete groups and filter the thread list. */
export function ThreadGroupsSection() {
  const groups = useRig((s) => s.threadGroups);
  const selectedGroupId = useRig((s) => s.selectedGroupId);
  const status = useRig((s) => s.status);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  // Clear a stale filter if the group disappeared (e.g. deleted elsewhere).
  useEffect(() => {
    if (selectedGroupId && !groups.some((g) => g.id === selectedGroupId)) {
      set({ selectedGroupId: null });
    }
  }, [groups, selectedGroupId]);

  if (status !== "connected" && groups.length === 0) return null;

  const create = async () => {
    const trimmed = name.trim().slice(0, 200);
    if (!trimmed || busy) return;
    setBusy(true);
    const selectedThreadId = get().selectedThreadId;
    const result = await run<ThreadGroupMutationResult>({
      type: "threadGroups.create",
      name: trimmed,
      threadIds: selectedThreadId ? [selectedThreadId] : undefined,
    });
    setBusy(false);
    if (!result) return;
    setName("");
    setCreating(false);
    // Optimistic until the push arrives; push replaces the list.
    set((s) => ({
      threadGroups: s.threadGroups.some((g) => g.id === result.group.id)
        ? s.threadGroups.map((g) => (g.id === result.group.id ? result.group : g))
        : [...s.threadGroups, result.group],
      selectedGroupId: result.group.id,
    }));
    if (result.skippedThreadIds.length) {
      showToast("Some threads were skipped (no longer exist).", "info");
    }
  };

  const remove = async (group: ThreadGroup) => {
    const ok = await confirmAction({
      title: `Delete group "${group.name}"?`,
      description: "Threads are not deleted — only the group.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    const result = await run<{ id: string; deleted: true }>({
      type: "threadGroups.delete",
      id: group.id,
    });
    if (!result) return;
    set((s) => ({
      threadGroups: s.threadGroups.filter((g) => g.id !== group.id),
      selectedGroupId: s.selectedGroupId === group.id ? null : s.selectedGroupId,
    }));
  };

  const selectGroup = (group: ThreadGroup | null) => {
    if (!group) {
      set({ selectedGroupId: null });
      return;
    }
    // Toggle off when clicking the active group.
    if (selectedGroupId === group.id) {
      set({ selectedGroupId: null });
      return;
    }
    set({ selectedGroupId: group.id });
    const threads = get().threads;
    const current = get().selectedThreadId;
    if (current && group.threadIds.includes(current)) return;
    const first = group.threadIds.find((id) => threads[id] && !threads[id]!.archivedAt);
    if (first) selectThread(first);
  };

  return (
    <div className="mb-3 border-b border-sidebar-border pb-3">
      <div className="group/groups flex h-7 items-center gap-0.5 pr-1 pl-2.5">
        <Layers className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
          Groups
        </span>
        {selectedGroupId && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Clear group filter"
            title="Show all threads"
            onClick={() => selectGroup(null)}
            className="text-muted-foreground"
          >
            <X />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={creating ? "Cancel" : "New group"}
          title={creating ? "Cancel" : "New group"}
          onClick={() => {
            setCreating((v) => !v);
            setName("");
          }}
          className={cn(
            "text-muted-foreground focus-visible:opacity-100 data-[state=open]:opacity-100",
            groups.length > 0 &&
              !creating &&
              "opacity-0 group-hover/groups:opacity-100",
          )}
          data-state={creating ? "open" : undefined}
        >
          {creating ? <X /> : <Plus />}
        </Button>
      </div>

      {creating && (
        <form
          className="px-2 pb-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setCreating(false);
                setName("");
              }
            }}
            placeholder="Group name"
            aria-label="Group name"
            autoFocus
            maxLength={200}
            disabled={busy}
            className="h-7 border-transparent bg-sidebar-accent text-[13px] shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-sidebar-accent"
          />
        </form>
      )}

      {groups.length === 0 && !creating ? (
        <p className="px-2.5 py-1 text-[12px] text-muted-foreground/80">
          Name a set of threads to filter the list.
        </p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {groups.map((g) => {
            const active = selectedGroupId === g.id;
            return (
              <li key={g.id} className="group/grow flex min-w-0 items-center">
                <button
                  type="button"
                  onClick={() => selectGroup(g)}
                  className={cn(
                    "flex h-8 min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-lg px-2.5 text-left text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                    active
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{g.name}</span>
                  {g.poppedOut && (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-sky-400/90"
                      title="Popped out"
                      aria-label="Popped out"
                    />
                  )}
                  <span className="shrink-0 tabular-nums text-2xs font-normal text-muted-foreground">
                    {g.threadIds.length}
                  </span>
                </button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Pop out ${g.name}`}
                  title={desktop?.popOut ? "Pop out group" : "Pop out (desktop only)"}
                  onClick={() => {
                    const threadId =
                      get().selectedThreadId && g.threadIds.includes(get().selectedThreadId!)
                        ? get().selectedThreadId!
                        : g.threadIds[0];
                    void popOutThread({ groupId: g.id, threadId });
                  }}
                  className="shrink-0 text-muted-foreground opacity-0 group-hover/grow:opacity-100 focus-visible:opacity-100"
                >
                  <PanelTopOpen />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Delete ${g.name}`}
                  title="Delete group"
                  onClick={() => void remove(g)}
                  className="mr-1 shrink-0 text-muted-foreground opacity-0 group-hover/grow:opacity-100 focus-visible:opacity-100"
                >
                  <Trash2 />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Add the current thread to a group (used from thread row menus). */
export async function addThreadToGroup(groupId: string, threadId: string) {
  const group = get().threadGroups.find((g) => g.id === groupId);
  if (!group) {
    showToast("Group not found");
    return;
  }
  if (group.threadIds.includes(threadId)) return;
  const result = await request<ThreadGroupMutationResult>({
    type: "threadGroups.update",
    id: groupId,
    threadIds: [...group.threadIds, threadId],
  });
  set((s) => ({
    threadGroups: s.threadGroups.map((g) => (g.id === result.group.id ? result.group : g)),
  }));
}
