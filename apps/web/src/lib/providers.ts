import type { ProviderId, ProviderStatus, Thread } from "@loomcode/contracts";
import { run } from "./connection";

const LAST_PROVIDER = "loom.lastProvider";

export const PROVIDER_BADGE: Record<ProviderId, { short: string; className: string }> = {
  claude: { short: "CL", className: "bg-orange-500/15 text-orange-300" },
  codex: { short: "CX", className: "bg-sky-500/15 text-sky-300" },
  gemini: { short: "GE", className: "bg-violet-500/15 text-violet-300" },
  opencode: { short: "OC", className: "bg-emerald-500/15 text-emerald-300" },
  cursor: { short: "CU", className: "bg-neutral-500/20 text-neutral-300" },
};

/** Name without the "(simulated)" suffix used in fake mode. */
export const displayName = (p: ProviderStatus | undefined, id: ProviderId) =>
  p?.name.replace(/ \(simulated\)$/, "") ?? id;

export function rememberProvider(id: ProviderId) {
  localStorage.setItem(LAST_PROVIDER, id);
}

/** The agent for new threads: the last one used if it's still ready, else Claude. */
export function defaultProvider(providers: ProviderStatus[]): ProviderId {
  const last = localStorage.getItem(LAST_PROVIDER);
  const ready = providers.filter((p) => p.ready);
  return (ready.find((p) => p.id === last) ?? ready[0])?.id ?? "claude";
}

export function createThread(projectId: string, providers: ProviderStatus[]) {
  return run<Thread>({ type: "thread.create", projectId, provider: defaultProvider(providers) });
}
