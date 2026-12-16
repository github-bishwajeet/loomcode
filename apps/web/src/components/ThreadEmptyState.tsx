import { useMemo, useState } from "react";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { createThread } from "../lib/providers";
import { selectThread, useRig } from "../store";
import { Wordmark } from "./Wordmark";

const LINES = [
  "Agents ready when you are.",
  "One thread. One job. Go.",
  "Pick a lane — or cut a new one.",
  "The workbench is empty. Fill it.",
];

/**
 * Center canvas when a project is open but no thread is selected.
 * Leads with the Wordmark (not the black app-icon tile) so it matches the sidebar brand.
 */
export function ThreadEmptyState() {
  const projects = useRig((s) => s.projects);
  const providers = useRig((s) => s.providers);
  const [busy, setBusy] = useState(false);
  const line = useMemo(() => LINES[Math.floor(Math.random() * LINES.length)]!, []);
  const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl";

  const start = async () => {
    const projectId = Object.keys(projects)[0];
    if (!projectId || busy) return;
    setBusy(true);
    try {
      const t = await createThread(projectId, providers);
      if (t) selectThread(t.id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rig-empty relative flex flex-1 flex-col items-center justify-center overflow-hidden px-6">
      <div aria-hidden className="rig-empty-glow pointer-events-none absolute inset-0" />
      {/* Abstract R-geometry: cobalt shards, no black tile */}
      <div aria-hidden className="rig-empty-shards pointer-events-none absolute inset-0">
        <span className="rig-empty-shard rig-empty-shard-a" />
        <span className="rig-empty-shard rig-empty-shard-b" />
        <span className="rig-empty-shard rig-empty-shard-c" />
      </div>
      <div className="rig-empty-stage relative flex max-w-md flex-col items-center text-center">
        <Wordmark className="mb-6 h-8 text-foreground drop-shadow-[0_8px_28px_rgba(0,113,227,0.22)]" />
        <p className="mb-1 text-[15px] font-medium tracking-tight text-foreground">{line}</p>
        <p className="mb-7 max-w-[22rem] text-[13px] leading-relaxed text-muted-foreground">
          Open a thread from the sidebar, or start fresh and let an agent take the next step.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void start()}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-foreground px-3.5 text-[13px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Starting…" : "New thread"}
          </button>
          <span className="kbd-hint inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
            or press
            <KbdGroup>
              <Kbd>{mod}</Kbd>
              <Kbd>N</Kbd>
            </KbdGroup>
          </span>
        </div>
      </div>
    </div>
  );
}
