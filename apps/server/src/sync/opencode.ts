import { DatabaseSync } from "node:sqlite";
import type { DiscoveredSession } from "./types.js";
import { clip, existsDir, existsFile, home } from "./util.js";

/** Scan OpenCode sessions from ~/.local/share/opencode/opencode.db. */
export function scanOpencode(): DiscoveredSession[] {
  const dbPath = home(".local", "share", "opencode", "opencode.db");
  if (!existsFile(dbPath)) return [];
  const out: DiscoveredSession[] = [];
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db
        .prepare(
          `SELECT id, directory, title, time_updated, time_created, time_archived
           FROM session
           WHERE time_archived IS NULL
           ORDER BY time_updated DESC
           LIMIT 500`,
        )
        .all() as {
        id: string;
        directory: string | null;
        title: string | null;
        time_updated: number | null;
        time_created: number | null;
        time_archived: number | null;
      }[];

      for (const row of rows) {
        const cwd = row.directory?.trim();
        if (!cwd) continue;
        let preview: string | null = null;
        try {
          const part = db
            .prepare(
              `SELECT data FROM part
               WHERE session_id = ? AND json_extract(data, '$.type') = 'text'
               ORDER BY time_created ASC LIMIT 1`,
            )
            .get(row.id) as { data: string } | undefined;
          if (part?.data) {
            const j = JSON.parse(part.data) as { text?: string };
            if (j.text) preview = clip(j.text, 120);
          }
        } catch {
          // older schemas may lack part table shape
        }
        const title = (row.title?.trim() || preview || `OpenCode ${row.id.slice(0, 8)}`).replace(
          /^New session - .*/,
          preview || `OpenCode ${row.id.slice(0, 8)}`,
        );
        out.push({
          source: "opencode",
          sessionId: row.id,
          provider: "opencode",
          cwd,
          title: clip(title, 72),
          preview,
          updatedAt: row.time_updated ?? row.time_created ?? 0,
          pathExists: existsDir(cwd),
        });
      }
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
  return out;
}
