import { AlertTriangle, WifiOff } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AgentsPanel } from "./components/AgentsPanel";
import { ConfirmHost } from "./components/confirm";
import { Intro } from "./components/Intro";
import { Onboarding } from "./components/Onboarding";
import { SettingsPanel } from "./components/SettingsPanel";
import { Sidebar } from "./components/Sidebar";
import { SetupGuide } from "./components/setup/SetupGuide";
import { ThreadView } from "./components/ThreadView";
import { desktop } from "./lib/desktop";
import { useRig } from "./store";

export function App() {
  return (
    <TooltipProvider delayDuration={400}>
      <Main />
      <SetupGuide />
      <ConfirmHost />
      <Toaster position="bottom-right" />
      <Intro />
    </TooltipProvider>
  );
}

function Main() {
  const status = useRig((s) => s.status);
  const server = useRig((s) => s.server);
  const hasProjects = useRig((s) => Object.keys(s.projects).length > 0);
  const thread = useRig((s) => (s.selectedThreadId ? s.threads[s.selectedThreadId] : undefined));
  const view = useRig((s) => s.view);

  if (!server)
    return (
      <div className="titlebar flex h-full items-center justify-center text-muted-foreground">
        <div className="flex flex-col items-center text-center">
          <img src="/icon.svg" alt="" className="mb-4 size-12 opacity-80" />
          <p className="flex items-center gap-2">
            <Spinner />
            {status === "connecting"
              ? "Connecting to Rig…"
              : "Waiting for the Rig server to start…"}
          </p>
          {!desktop && (
            <p className="mt-2 text-sm text-muted-foreground/70">
              Run `bun dev` in the project folder if it isn't running.
            </p>
          )}
        </div>
      </div>
    );

  return (
    <div className="flex h-full flex-col">
      {status !== "connected" && (
        <div className="flex items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200">
          <WifiOff className="size-3.5" /> Lost connection to the Rig server. Reconnecting…
        </div>
      )}
      {server.warnings.map((w) => (
        <div
          key={w}
          className="flex items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200"
        >
          <AlertTriangle className="size-3.5" /> {w}
        </div>
      ))}
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="flex min-w-0 flex-1 flex-col bg-background">
          {(view !== "thread" || !thread) && desktop && (
            <div className="titlebar h-[52px] shrink-0" />
          )}
          {view === "agents" ? (
            <AgentsPanel />
          ) : view === "settings" ? (
            <SettingsPanel />
          ) : thread ? (
            <ThreadView key={thread.id} thread={thread} />
          ) : hasProjects ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">
              Pick a thread, or start a new one from the sidebar.
            </div>
          ) : (
            <Onboarding />
          )}
        </main>
      </div>
    </div>
  );
}
