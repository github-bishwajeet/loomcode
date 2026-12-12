import type { ProviderId, ProviderStatus, Thread } from "@rigcode/contracts";
import { run } from "./connection";

const LAST_PROVIDER = "rig.lastProvider";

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
