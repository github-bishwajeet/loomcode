import { ArrowDownToLine, ExternalLink, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { desktop, type UpdateState } from "../lib/desktop";
import { useRig } from "../store";

/**
 * Sidebar footer: the Rig version, and the state of the background updater. Updates download
 * on their own; once one is ready, Restart applies it, or it goes in the next time Rig quits.
 */
export function UpdateCard() {
  const version = useRig((s) => s.server?.version);
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<UpdateState>({ status: "idle" });
  const [installing, setInstalling] = useState(false);
  const announced = useRef<string | null>(null);

  useEffect(() => {
    const updates = desktop?.updates;
    if (!updates) return;
    void updates.state().then((s) => {
      setEnabled(s.enabled);
      setState(s.state);
    });
    return updates.onChange(setState);
  }, []);

  useEffect(() => {
    if (state.status === "ready" && announced.current !== state.version) {
      announced.current = state.version;
      toast(`Rig ${state.version} is ready`, {
        description: "Restart to update now, or it installs the next time you quit.",
        action: { label: "Restart", onClick: () => void install() },
      });
    }
  });

  const install = async () => {
    setInstalling(true);
    if (!(await desktop?.updates?.install())) setInstalling(false);
  };
  const check = async () => {
    const s = await desktop?.updates?.check();
    if (s?.status === "current") toast(`Rig ${version} is the latest version.`);
    if (s?.status === "error") toast.error(s.message);
  };

  if (state.status === "downloading") {
    const pct = state.total ? Math.round((state.received / state.total) * 100) : 0;
    return (
      <div className="space-y-1.5 rounded-lg border bg-card/60 p-2.5 text-xs">
        <p className="flex items-center gap-1.5 text-muted-foreground">
          <ArrowDownToLine className="size-3.5 shrink-0" />
          <span className="truncate">Downloading {state.version}</span>
          <span className="ml-auto tabular-nums">{pct}%</span>
        </p>
        <Progress value={pct} className="h-1" />
      </div>
    );
  }

  if (state.status === "ready")
    return (
      <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs">
        <p className="text-emerald-200">
          Rig {state.version} is ready. It installs when you quit, or now:
        </p>
        <Button size="xs" className="w-full" disabled={installing} onClick={() => void install()}>
          {installing ? <Spinner /> : <RotateCw />} Restart to update
        </Button>
      </div>
    );

  if (state.status === "unsupported")
    return (
      <div className="space-y-2 rounded-lg border bg-card/60 p-2.5 text-xs">
        <p className="text-foreground/80">Rig {state.version} is available.</p>
        <p className="text-muted-foreground">{state.reason}.</p>
        <Button asChild size="xs" variant="outline" className="w-full">
          <a href={state.url} target="_blank" rel="noreferrer">
            Download <ExternalLink />
          </a>
        </Button>
      </div>
    );

  if (!version) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          disabled={!enabled || state.status === "checking"}
          onClick={() => void check()}
          className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] text-muted-foreground/70 outline-none hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default"
        >
          {state.status === "checking" && <Spinner className="size-3" />}
          Rig {version}
        </button>
      </TooltipTrigger>
      {enabled && <TooltipContent side="right">Check for updates</TooltipContent>}
    </Tooltip>
  );
}
