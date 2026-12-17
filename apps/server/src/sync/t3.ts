import { readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ProviderId } from "@rigcode/contracts";
import type { DiscoveredSession } from "./types.js";
import { clip, existsDir, existsFile, home, mtimeMs } from "./util.js";

function mapT3Provider(raw: string | null | undefined): ProviderId {
  const s = (raw ?? "").toLowerCase();
  if (s.includes("codex")) return "codex";
  if (s.includes("cursor")) return "cursor";
  if (s.includes("gemini")) return "gemini";
  if (s.includes("opencode")) return "opencode";
  return "claude";
}

/** Claude encodes project paths as `-`-joined segments under ~/.claude/projects. */
function claudeProjectDir(cwd: string): string {
  const enc = cwd.replace(/[/\\.]/g, "-");
  return home(".claude", "projects", enc.startsWith("-") ? enc : `-${enc}`);
}

/** Newest Claude session id for a cwd, if any. */
function claudeSessionForCwd(cwd: string): { sessionId: string; updatedAt: number } | null {
  const dir = claudeProjectDir(cwd);
  if (!existsDir(dir)) return null;
  let best: { sessionId: string; updatedAt: number } | null = null;
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".jsonl")) continue;
      const sessionId = name.slice(0, -".jsonl".length);
      const updatedAt = mtimeMs(join(dir, name));
      if (!best || updatedAt > best.updatedAt) best = { sessionId, updatedAt };
    }
  } catch {
    return null;
  }
  return best;
}

type ProjectRow = {
  project_id: string;
  title: string;
  workspace_root: string;
  deleted_at: string | null;
};

type ThreadRow = {
  thread_id: string;
  project_id: string;
  title: string | null;
  worktree_path: string | null;
  updated_at: string | null;
  deleted_at: string | null;
  archived_at: string | null;
  model_selection_json: string | null;
};

/** Scan T3 Code projects/threads from ~/.t3/userdata/statev2.sqlite. */
export function scanT3(): DiscoveredSession[] {
  const dbPath = home(".t3", "userdata", "statev2.sqlite");
  if (!existsFile(dbPath)) return [];
  const out: DiscoveredSession[] = [];
  const seen = new Set<string>();

  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const projects = db
        .prepare(
          `SELECT project_id, title, workspace_root, deleted_at
           FROM projection_projects
           WHERE deleted_at IS NULL`,
        )
        .all() as ProjectRow[];
      const projectById = new Map(projects.map((p) => [p.project_id, p]));

      // Prefer legacy runtime table — has Claude resume ids.
      const runtimeByThread = new Map<
        string,
        { resume: string | null; cwd: string | null; provider: string | null }
      >();
      try {
        const rows = db
          .prepare(
            `SELECT thread_id, provider_name, resume_cursor_json, runtime_payload_json
             FROM provider_session_runtime`,
          )
          .all() as {
          thread_id: string;
          provider_name: string | null;
          resume_cursor_json: string | null;
          runtime_payload_json: string | null;
        }[];
        for (const r of rows) {
          let resume: string | null = null;
          let cwd: string | null = null;
          try {
            if (r.resume_cursor_json) {
              const j = JSON.parse(r.resume_cursor_json) as { resume?: string };
              resume = typeof j.resume === "string" ? j.resume : null;
            }
          } catch {
            /* ignore */
          }
          try {
            if (r.runtime_payload_json) {
              const j = JSON.parse(r.runtime_payload_json) as { cwd?: string };
              cwd = typeof j.cwd === "string" ? j.cwd : null;
            }
          } catch {
            /* ignore */
          }
          runtimeByThread.set(r.thread_id, {
            resume,
            cwd,
            provider: r.provider_name,
          });
        }
      } catch {
        // table may be empty/missing on fresh installs
      }

      // v2 provider session cwd as fallback
      const v2Cwd = new Map<string, string>();
      try {
        const rows = db
          .prepare(
            `SELECT thread_id, payload_json, provider, provider_instance_id
             FROM orchestration_v2_projection_provider_sessions`,
          )
          .all() as {
          thread_id: string;
          payload_json: string | null;
          provider: string | null;
          provider_instance_id: string | null;
        }[];
        for (const r of rows) {
          try {
            if (!r.payload_json) continue;
            const j = JSON.parse(r.payload_json) as { cwd?: string };
            if (typeof j.cwd === "string" && j.cwd) v2Cwd.set(r.thread_id, j.cwd);
          } catch {
            /* ignore */
          }
          if (!runtimeByThread.has(r.thread_id)) {
            runtimeByThread.set(r.thread_id, {
              resume: null,
              cwd: v2Cwd.get(r.thread_id) ?? null,
              provider: r.provider_instance_id ?? r.provider,
            });
          }
        }
      } catch {
        /* ignore */
      }

      let threads: ThreadRow[] = [];
      try {
        threads = db
          .prepare(
            `SELECT thread_id, project_id, title, worktree_path, updated_at, deleted_at, archived_at,
                    model_selection_json
             FROM projection_threads
             WHERE deleted_at IS NULL`,
          )
          .all() as ThreadRow[];
      } catch {
        threads = [];
      }

      // Also surface v2-only threads
      try {
        const v2 = db
          .prepare(
            `SELECT thread_id, project_id, title, updated_at, deleted_at, archived_at, payload_json,
                    provider_instance_id, default_provider
             FROM orchestration_v2_projection_threads
             WHERE deleted_at IS NULL`,
          )
          .all() as {
          thread_id: string;
          project_id: string;
          title: string | null;
          updated_at: string | null;
          deleted_at: string | null;
          archived_at: string | null;
          payload_json: string | null;
          provider_instance_id: string | null;
          default_provider: string | null;
        }[];
        const have = new Set(threads.map((t) => t.thread_id));
        for (const t of v2) {
          if (have.has(t.thread_id)) continue;
          let worktree: string | null = null;
          try {
            if (t.payload_json) {
              const j = JSON.parse(t.payload_json) as { worktreePath?: string };
              worktree = typeof j.worktreePath === "string" ? j.worktreePath : null;
            }
          } catch {
            /* ignore */
          }
          threads.push({
            thread_id: t.thread_id,
            project_id: t.project_id,
            title: t.title,
            worktree_path: worktree,
            updated_at: t.updated_at,
            deleted_at: t.deleted_at,
            archived_at: t.archived_at,
            model_selection_json: JSON.stringify({
              instanceId: t.provider_instance_id ?? t.default_provider,
            }),
          });
        }
      } catch {
        /* ignore */
      }

      for (const t of threads) {
        if (t.archived_at) continue;
        const project = projectById.get(t.project_id);
        const rt = runtimeByThread.get(t.thread_id);
        const cwd = rt?.cwd || t.worktree_path || project?.workspace_root || "";
        if (!cwd) continue;

        let provider = mapT3Provider(rt?.provider);
        try {
          if (t.model_selection_json) {
            const j = JSON.parse(t.model_selection_json) as { instanceId?: string };
            if (j.instanceId) provider = mapT3Provider(j.instanceId);
          }
        } catch {
          /* ignore */
        }

        let sessionId = rt?.resume ?? null;
        if (!sessionId && provider === "claude") {
          const hit = claudeSessionForCwd(cwd);
          if (hit) sessionId = hit.sessionId;
        }

        const key = `${sessionId ?? t.thread_id}:${cwd}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const updatedAt = t.updated_at ? Date.parse(t.updated_at) : 0;
        const title = (t.title?.trim() || "T3 thread").replace(/\s+/g, " ");
        if (title === "Deleted thread") continue;

        out.push({
          source: "t3",
          sessionId,
          provider,
          cwd,
          title: clip(title, 72),
          preview: null,
          updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
          pathExists: existsDir(cwd),
        });
      }

      // Projects with no threads still appear as project-only rows (sessionId null).
      for (const p of projects) {
        const cwd = p.workspace_root;
        if (!cwd || cwd.endsWith("/.t3/scratch")) continue;
        const hasThread = out.some((s) => s.cwd === cwd || s.cwd.startsWith(cwd + "/"));
        if (hasThread) continue;
        const key = `project:${cwd}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          source: "t3",
          sessionId: null,
          provider: "claude",
          cwd,
          title: p.title || cwd.split("/").pop() || "T3 project",
          preview: "Project only — no thread attached",
          updatedAt: 0,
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
