import type { ProviderId, SyncSource } from "@rigcode/contracts";

/** One discoverable chat/session before Rig marks duplicates. */
export type DiscoveredSession = {
  source: SyncSource;
  /** Opaque id for the foreign tool (Claude/Codex/etc. session id). */
  sessionId: string | null;
  provider: ProviderId;
  cwd: string;
  title: string;
  preview: string | null;
  updatedAt: number;
  /** False when the folder is gone — project can't be added. */
  pathExists: boolean;
};
