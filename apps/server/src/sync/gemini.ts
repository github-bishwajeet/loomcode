import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DiscoveredSession } from "./types.js";
import {
  clip,
  contentText,
  existsDir,
  existsFile,
  forEachJsonlLine,
  home,
  listDirs,
  listFiles,
  mtimeMs,
} from "./util.js";

/** Scan Gemini CLI chats under ~/.gemini/tmp/<project>/chats. */
export function scanGemini(): DiscoveredSession[] {
  const tmp = home(".gemini", "tmp");
  if (!existsDir(tmp)) return [];
  const out: DiscoveredSession[] = [];

  for (const slug of listDirs(tmp)) {
    const projectDir = join(tmp, slug);
    let cwd = "";
    const rootFile = join(projectDir, ".project_root");
    if (existsFile(rootFile)) {
      try {
        cwd = readFileSync(rootFile, "utf8").trim();
      } catch {
        cwd = "";
      }
    }
    // Fallback: projects.json maps cwd → slug
    if (!cwd) {
      const projectsFile = home(".gemini", "projects.json");
      if (existsFile(projectsFile)) {
        try {
          const data = JSON.parse(readFileSync(projectsFile, "utf8")) as {
            projects?: Record<string, string>;
          };
          for (const [path, name] of Object.entries(data.projects ?? {})) {
            if (name === slug) {
              cwd = path;
              break;
            }
          }
        } catch {
          // ignore
        }
      }
    }
    if (!cwd) continue;

    const chatsDir = join(projectDir, "chats");
    if (!existsDir(chatsDir)) continue;
    for (const name of listFiles(chatsDir)) {
      if (!name.endsWith(".jsonl")) continue;
      const file = join(chatsDir, name);
      let sessionId = "";
      let title = "";
      let preview: string | null = null;
      let updatedAt = mtimeMs(file);

      forEachJsonlLine(file, (obj) => {
        if (!sessionId && typeof obj.sessionId === "string") sessionId = obj.sessionId;
        if (typeof obj.lastUpdated === "string") {
          const t = Date.parse(obj.lastUpdated);
          if (Number.isFinite(t)) updatedAt = Math.max(updatedAt, t);
        }
        if (typeof obj.timestamp === "string") {
          const t = Date.parse(obj.timestamp);
          if (Number.isFinite(t)) updatedAt = Math.max(updatedAt, t);
        }
        if (!title && obj.type === "user") {
          const text = contentText(obj.content);
          if (text && !text.startsWith("<session_context>")) {
            title = clip(text, 72);
            preview = clip(text, 120);
          }
        }
        return !(sessionId && title);
      });

      if (!sessionId) {
        // filename like session-2026-12-12T19-22-5f0b880e.jsonl
        const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(name);
        if (m) sessionId = m[1]!;
        else sessionId = name.replace(/\.jsonl$/, "");
      }

      out.push({
        source: "gemini",
        sessionId,
        provider: "gemini",
        cwd,
        title: title || `Gemini ${sessionId.slice(0, 8)}`,
        preview,
        updatedAt,
        pathExists: existsDir(cwd),
      });
    }
  }
  return out;
}
