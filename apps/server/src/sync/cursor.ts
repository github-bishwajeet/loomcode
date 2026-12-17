import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { DiscoveredSession } from "./types.js";
import { clip, existsDir, existsFile, home, listDirs, mtimeMs } from "./util.js";

function decodeMeta(value: string): Record<string, unknown> | null {
  try {
    const json = Buffer.from(value, "hex").toString("utf8");
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    try {
      return JSON.parse(value) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

function blobText(data: unknown): string {
  if (typeof data === "string") return data;
  if (data instanceof Uint8Array || Buffer.isBuffer(data))
    return Buffer.from(data).toString("utf8");
  return "";
}

function workspaceFromBlobs(db: DatabaseSync): string | null {
  try {
    const rows = db.prepare("SELECT data FROM blobs").all() as { data: unknown }[];
    for (const row of rows) {
      const raw = blobText(row.data);
      if (!raw.includes("Workspace Path")) continue;
      try {
        const j = JSON.parse(raw) as { content?: string };
        const m = /Workspace Path:\s*([^\n\\]+)/.exec(j.content ?? raw);
        if (m?.[1]) return m[1].trim();
      } catch {
        const m = /Workspace Path:\s*([^\n\\]+)/.exec(raw);
        if (m?.[1]) return m[1].trim();
      }
    }
  } catch {
    // ignore
  }
  return null;
}

/** Scan Cursor agent chats under ~/.cursor/chats. */
export function scanCursor(): DiscoveredSession[] {
  const root = home(".cursor", "chats");
  if (!existsDir(root)) return [];
  const out: DiscoveredSession[] = [];

  for (const bucket of listDirs(root)) {
    const bucketDir = join(root, bucket);
    for (const agentId of listDirs(bucketDir)) {
      const dbPath = join(bucketDir, agentId, "store.db");
      if (!existsFile(dbPath)) continue;
      let title = "Cursor agent";
      let createdAt = mtimeMs(dbPath);
      let cwd = "";
      try {
        const db = new DatabaseSync(dbPath, { readOnly: true });
        try {
          const meta = db.prepare("SELECT value FROM meta WHERE key = ?").get("0") as
            | { value: string }
            | undefined;
          if (meta?.value) {
            const j = decodeMeta(meta.value);
            if (j) {
              if (typeof j.name === "string" && j.name.trim()) title = j.name.trim();
              if (typeof j.createdAt === "number") createdAt = j.createdAt;
              if (typeof j.agentId === "string" && j.agentId !== agentId) {
                // prefer folder id for --resume
              }
            }
          }
          cwd = workspaceFromBlobs(db) ?? "";
        } finally {
          db.close();
        }
      } catch {
        continue;
      }
      if (!cwd) continue;
      out.push({
        source: "cursor",
        sessionId: agentId,
        provider: "cursor",
        cwd,
        title: title === "New Agent" ? `Cursor ${agentId.slice(0, 8)}` : clip(title, 72),
        preview: null,
        updatedAt: createdAt,
        pathExists: existsDir(cwd),
      });
    }
  }
  return out;
}
