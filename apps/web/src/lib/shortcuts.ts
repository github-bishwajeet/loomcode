import { get, selectThread, set } from "../store";
import { request } from "./connection";
import { createThread } from "./providers";

const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl";

/** Shown in Settings. ⌘K (search) is handled by the sidebar. */
export const SHORTCUTS = [
  { label: "Search threads", keys: [mod, "K"] },
  { label: "New thread in this project", keys: [mod, "N"] },
  { label: "Stop the agent", keys: [mod, "."] },
  { label: "Show or hide the terminal", keys: [mod, "J"] },
  { label: "Settings", keys: [mod, ","] },
  { label: "Previous or next thread", keys: [mod, "⇧", "[ ]"] },
];

/** Threads in sidebar order: projects by creation, newest thread first within each. */
function threadOrder() {
  const { projects, threads } = get();
  return Object.values(projects)
    .sort((a, b) => a.createdAt - b.createdAt)
    .flatMap((p) =>
      Object.values(threads)
        .filter((t) => t.projectId === p.id && !t.archivedAt)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    );
}

export function installShortcuts() {
  window.addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const { selectedThreadId, threads, providers } = get();
    const thread = selectedThreadId ? threads[selectedThreadId] : undefined;
    const key = e.key.toLowerCase();
    if (key === "n" && !e.shiftKey) {
      const projectId = thread?.projectId ?? Object.keys(get().projects)[0];
      if (!projectId) return;
      e.preventDefault();
      void createThread(projectId, providers).then((t) => t && selectThread(t.id));
    } else if (key === "." && thread?.status === "running") {
      e.preventDefault();
      void request({ type: "turn.interrupt", threadId: thread.id });
    } else if (key === ",") {
      e.preventDefault();
      set({ view: "settings" });
    } else if (e.shiftKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
      const order = threadOrder();
      if (!order.length) return;
      e.preventDefault();
      const at = order.findIndex((t) => t.id === selectedThreadId);
      const step = e.code === "BracketRight" ? 1 : -1;
      const next = order[(at + step + order.length) % order.length];
      if (next) selectThread(next.id);
    }
  });
}
