import type { ProviderStatus } from "@rigcode/contracts";
import { CheckCircle2, CircleDashed, RefreshCw, XCircle } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { request } from "../lib/connection";
import { displayName } from "../lib/providers";
import { showToast, useRig } from "../store";
import { ProviderIcon } from "./ProviderIcon";
import { FixCommand } from "./setup/FixCommand";

/** Status of every coding agent Rig knows about, with the fix for anything not ready. */
export function AgentsPanel() {
  const providers = useRig((s) => s.providers);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await request({ type: "providers.list", refresh: true });
    } catch (err) {
      showToast((err as Error).message);
    }
    setRefreshing(false);
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-2xl px-6 py-8">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Agents</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Rig drives the coding agents installed on this Mac, using their own sign-in. Pick one
              when you start a thread.
            </p>
          </div>
          <Button variant="outline" onClick={refresh} disabled={refreshing} className="shrink-0">
            {refreshing ? <Spinner /> : <RefreshCw />} Check again
          </Button>
        </div>
        {providers.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Looking for installed agents…
          </p>
        ) : (
          <div className="space-y-2">
            {providers.map((p) => (
              <AgentRow key={p.id} p={p} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function AgentRow({ p }: { p: ProviderStatus }) {
  const state = p.ready
    ? {
        icon: <CheckCircle2 />,
        text: "Ready",
        className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
      }
    : !p.supported
      ? {
          icon: <CircleDashed />,
          text: p.installed ? "Installed, support coming soon" : "Support coming soon",
          className: "text-muted-foreground",
        }
      : {
          icon: <XCircle />,
          text: "Needs setup",
          className: "border-amber-500/30 bg-amber-500/10 text-amber-300",
        };
  const showFix = p.fix && (p.supported || p.installed);

  return (
    <Card size="sm" className="gap-0 px-4 py-3">
      <div className="flex items-center gap-3">
        <ProviderIcon id={p.id} size={18} />
        <span className="font-medium text-foreground">{displayName(p, p.id)}</span>
        {p.version && <span className="font-mono text-xs text-muted-foreground">{p.version}</span>}
        <Badge variant="outline" className={`ml-auto ${state.className}`}>
          {state.icon} {state.text}
        </Badge>
      </div>
      {(p.detail || showFix) && (
        <div className="mt-2 space-y-1.5 pl-[30px] text-sm">
          {p.detail && p.supported && <p className="text-muted-foreground">{p.detail}</p>}
          {showFix && <FixCommand text={p.fix as string} />}
          {p.capabilities.approvals === "none" && p.supported && (
            <p className="text-xs text-muted-foreground">
              This agent can't ask before each action, so threads run read-only or fully
              auto-approved.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
