import type {
  ExternalSession,
  SyncListResult,
  SyncSource,
  SyncSourceStatus,
} from "@rigcode/contracts";
import { scanClaude } from "./claude.js";
import { scanCodex } from "./codex.js";
import { scanCursor } from "./cursor.js";
import { scanGemini } from "./gemini.js";
import { scanOpencode } from "./opencode.js";
import { scanT3 } from "./t3.js";
import type { DiscoveredSession } from "./types.js";

export const SYNC_SOURCES: SyncSource[] = [
  "claude",
  "codex",
  "cursor",
  "t3",
  "opencode",
  "gemini",
];

const SCANNERS: Record<SyncSource, () => DiscoveredSession[]> = {
  claude: scanClaude,
  codex: scanCodex,
  cursor: scanCursor,
  t3: scanT3,
  opencode: scanOpencode,
  gemini: scanGemini,
};

function externalId(s: DiscoveredSession): string {
  return `${s.source}:${s.sessionId ?? "project"}:${s.cwd}`;
}

/** Discover foreign sessions and mark ones Rig already has by sessionId. */
export function listExternalSessions(
  importedSessionIds: Set<string>,
  sources?: SyncSource[],
): SyncListResult {
  const want = sources?.length ? sources : SYNC_SOURCES;
  const sourceStatuses: SyncSourceStatus[] = [];
  const sessions: ExternalSession[] = [];

  for (const source of want) {
    let discovered: DiscoveredSession[] = [];
    let error: string | undefined;
    try {
      discovered = SCANNERS[source]();
    } catch (e) {
      error = (e as Error).message;
      discovered = [];
    }
    sourceStatuses.push({
      id: source,
      available: !error && discovered.length >= 0,
      count: discovered.length,
      error,
    });
    for (const d of discovered) {
      const alreadyImported = !!(d.sessionId && importedSessionIds.has(d.sessionId));
      sessions.push({
        id: externalId(d),
        source: d.source,
        provider: d.provider,
        sessionId: d.sessionId,
        cwd: d.cwd,
        title: d.title,
        preview: d.preview,
        updatedAt: d.updatedAt,
        pathExists: d.pathExists,
        alreadyImported,
      });
    }
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return { sessions, sources: sourceStatuses };
}
