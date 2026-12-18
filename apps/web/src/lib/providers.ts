import type { ProviderId, ProviderStatus, Thread } from "@rigcode/contracts";
import { run } from "./connection";
import { settings } from "./settings";

const LAST_PROVIDER = "rig.lastProvider";

/** Name without the "(simulated)" suffix used in fake mode. */
export const displayName = (p: ProviderStatus | undefined, id: ProviderId) =>
  p?.name.replace(/ \(simulated\)$/, "") ?? id;

export function rememberProvider(id: ProviderId) {
  localStorage.setItem(LAST_PROVIDER, id);
}

/**
 * The agent for new threads: the one picked in Settings, else the last one used, if it's ready;
 * otherwise the first ready one, else Claude.
 */
export function defaultProvider(providers: ProviderStatus[]): ProviderId {
  const last = settings().defaultProvider ?? localStorage.getItem(LAST_PROVIDER);
  const ready = providers.filter((p) => p.ready);
  return (ready.find((p) => p.id === last) ?? ready[0])?.id ?? "claude";
}

export async function createThread(projectId: string, providers: ProviderStatus[]) {
  const thread = await run<Thread>({
    type: "thread.create",
    projectId,
    provider: defaultProvider(providers),
    saveTokens: settings().saveTokens,
  });
  const mode = settings().defaultMode;
  if (thread && thread.mode !== mode) {
    await run({ type: "thread.setMode", threadId: thread.id, mode });
    return { ...thread, mode };
  }
  return thread;
}
