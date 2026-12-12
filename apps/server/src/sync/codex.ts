import { join } from "node:path";
import type { DiscoveredSession } from "./types.js";
import { clip, existsDir, forEachJsonlLine, home, listDirs, listFiles, mtimeMs } from "./util.js";

/** Recursively collect rollout-*.jsonl under ~/.codex/sessions. */
function collectRollouts(dir: string, into: string[]) {
  for (const name of listFiles(dir)) {
    if (name.startsWith("rollout-") && name.endsWith(".jsonl")) into.push(join(dir, name));
  }
  for (const name of listDirs(dir)) collectRollouts(join(dir, name), into);
}

/** Scan Codex app-server sessions. */
export function scanCodex(): DiscoveredSession[] {
  const root = home(".codex", "sessions");
  if (!existsDir(root)) return [];
  const files: string[] = [];
  collectRollouts(root, files);
  const out: DiscoveredSession[] = [];

  for (const file of files) {
    let sessionId = "";
    let cwd = "";
    let title = "";
    let preview: string | null = null;
    let updatedAt = mtimeMs(file);

    forEachJsonlLine(file, (obj) => {
      const type = obj.type;
      const payload = (obj.payload ?? obj) as Record<string, unknown>;
      if (typeof obj.timestamp === "string") {
        const t = Date.parse(obj.timestamp);
        if (Number.isFinite(t)) updatedAt = Math.max(updatedAt, t);
      }
      if (type === "session_meta" || type === "session_meta_event") {
        const id = payload.session_id ?? payload.id;
        if (typeof id === "string") sessionId = id;
        if (typeof payload.cwd === "string") cwd = payload.cwd;
      }
      if (!title && (type === "event_msg" || type === "response_item" || type === "turn_item")) {
        // user message variants across Codex versions
        const msg =
          (payload.message as Record<string, unknown> | undefined) ??
          (payload as Record<string, unknown>);
        const role = msg.role ?? payload.role ?? payload.type;
        if (role === "user" || payload.type === "userMessage") {
          const content = msg.content ?? payload.content ?? payload.text;
          let text = "";
          if (typeof content === "string") text = content;
          else if (Array.isArray(content)) {
            text = content
              .map((c) =>
                typeof c === "string"
                  ? c
                  : c && typeof c === "object" && "text" in c
                    ? String((c as { text: unknown }).text ?? "")
                    : "",
              )
              .join("\n");
          }
          const cleaned = text
            .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, "")
            .trim();
          if (cleaned) {
            title = clip(cleaned, 72);
            preview = clip(cleaned, 120);
          }
        }
      }
      // Also check thread_items-style embedded in jsonl
      if (!title && payload.type === "userMessage") {
        const content = payload.content;
        if (Array.isArray(content)) {
          const text = content
            .map((c) =>
              c && typeof c === "object" && (c as { type?: string }).type === "text"
                ? String((c as { text?: string }).text ?? "")
                : "",
            )
            .join("\n")
            .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, "")
            .trim();
          if (text) {
            title = clip(text, 72);
            preview = clip(text, 120);
          }
        }
      }
      return !(sessionId && cwd && title);
    });

    if (!sessionId || !cwd) continue;
    out.push({
      source: "codex",
      sessionId,
      provider: "codex",
      cwd,
      title: title || `Codex ${sessionId.slice(0, 8)}`,
      preview,
      updatedAt,
      pathExists: existsDir(cwd),
    });
  }
  return out;
}
