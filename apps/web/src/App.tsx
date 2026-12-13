import { AlertTriangle, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AgentsPanel } from "./components/AgentsPanel";
import { ConfirmHost } from "./components/confirm";
import { Intro } from "./components/Intro";
import { Onboarding } from "./components/Onboarding";
import { SettingsPanel } from "./components/SettingsPanel";
import { SidebarFrame } from "./components/Sidebar";
import { SetupGuide } from "./components/setup/SetupGuide";
import { ThreadView } from "./components/ThreadView";
import { SyncPanel } from "./components/SyncPanel";
import { UsagePanel } from "./components/UsagePanel";
import { desktop } from "./lib/desktop";
import { type ConnStatus, hasBooted, useRig } from "./store";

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
  // Kept for this page load: once Rig has connected before, a refresh should not cover the app.
  const [returning] = useState(() => hasBooted());
  const showStatus = useConnectionBanner(status);

  if (!server && !returning)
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
    <div className="flex h-full min-w-0 flex-col overflow-hidden">
      {showStatus && (
        <div className="flex min-w-0 items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200">
          <WifiOff className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            {status === "disconnected"
              ? "Lost connection to the Rig server. Reconnecting…"
              : "Connecting to Rig…"}
          </span>
        </div>
      )}
      {server?.warnings.map((w) => (
        <div
          key={w}
          className="flex min-w-0 items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200"
        >
          <AlertTriangle className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{w}</span>
        </div>
      ))}
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <SidebarFrame />
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
          {(view !== "thread" || !thread) && desktop && (
            <div className="titlebar h-[52px] shrink-0" />
          )}
          {view === "agents" ? (
            <AgentsPanel />
          ) : view === "sync" ? (
            <SyncPanel />
          ) : view === "usage" ? (
            <UsagePanel />
          ) : view === "settings" ? (
            <SettingsPanel />
          ) : thread ? (
            <ThreadView key={thread.id} thread={thread} />
          ) : !server ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">
              <span className="flex items-center gap-2">
                <Spinner /> Connecting to Rig…
              </span>
            </div>
          ) : hasProjects ? (
            <div className="flex flex-1 flex-col items-center justify-center text-[13px] text-muted-foreground">
              <svg
                viewBox="0 0 1024 1024"
                className="mb-4 size-12"
                aria-hidden
              >
                <rect width="1024" height="1024" rx="228" fill="#000" />
                <path
                  fill="#fff"
                  fillRule="evenodd"
                  d="M300 300H724V724H300Z M456 384H580V472H456Z M456 724V590L590 724Z M724 520L640 590L724 660Z"
                />
              </svg>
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

/** A dropped connection shows at once. The first connect of a reload stays quiet unless it takes a moment. */
function useConnectionBanner(status: ConnStatus) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (status === "connected") {
      setSlow(false);
      return;
    }
    if (status !== "connecting") return;
    const timer = setTimeout(() => setSlow(true), 500);
    return () => clearTimeout(timer);
  }, [status]);
  if (status === "disconnected") return true;
  return status === "connecting" && slow;
}
