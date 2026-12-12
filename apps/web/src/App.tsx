import { AlertTriangle, WifiOff } from "lucide-react";
import { AgentsPanel } from "./components/AgentsPanel";
import { Onboarding } from "./components/Onboarding";
import { Sidebar } from "./components/Sidebar";
import { SetupGuide } from "./components/setup/SetupGuide";
import { ThreadView } from "./components/ThreadView";
import { desktop } from "./lib/desktop";
import { useRig } from "./store";

export function App() {
  const status = useRig((s) => s.status);
  const server = useRig((s) => s.server);
  const toast = useRig((s) => s.toast);
  const hasProjects = useRig((s) => Object.keys(s.projects).length > 0);
  const thread = useRig((s) => (s.selectedThreadId ? s.threads[s.selectedThreadId] : undefined));
  const view = useRig((s) => s.view);

  if (!server)
    return (
      <div className="titlebar flex h-full items-center justify-center text-neutral-400">
        <div className="text-center">
          <img src="/icon.svg" alt="" className="mx-auto mb-4 size-12 opacity-80" />
          <p>
            {status === "connecting"
              ? "Connecting to Rig…"
              : "Waiting for the Rig server to start…"}
          </p>
          {!desktop && (
            <p className="mt-2 text-sm text-neutral-600">
              Run `bun dev` in the project folder if it isn't running.
            </p>
          )}
        </div>
      </div>
    );

  return (
    <div className="flex h-full flex-col">
      {status !== "connected" && (
        <div className="flex items-center gap-2 bg-amber-900/60 px-4 py-1.5 text-sm text-amber-100">
          <WifiOff size={14} /> Lost connection to the Rig server — reconnecting…
        </div>
      )}
      {server.warnings.map((w) => (
        <div
          key={w}
          className="flex items-center gap-2 bg-amber-950/60 px-4 py-1.5 text-sm text-amber-200"
        >
          <AlertTriangle size={14} /> {w}
        </div>
      ))}
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="flex min-w-0 flex-1 flex-col">
          {(view === "agents" || !thread) && desktop && <div className="titlebar h-11 shrink-0" />}
          {view === "agents" ? (
            <AgentsPanel />
          ) : thread ? (
            <ThreadView key={thread.id} thread={thread} />
          ) : hasProjects ? (
            <div className="flex flex-1 items-center justify-center text-neutral-500">
              Pick a thread, or start a new one from the sidebar.
            </div>
          ) : (
            <Onboarding />
          )}
        </main>
      </div>
      <SetupGuide />
      {toast && (
        <div
          role={toast.kind === "error" ? "alert" : "status"}
          className={`fixed right-4 bottom-4 z-50 max-w-md rounded-md border px-4 py-2 text-sm shadow-lg ${
            toast.kind === "error"
              ? "border-red-800 bg-red-950 text-red-100"
              : "border-neutral-700 bg-neutral-900 text-neutral-100"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
