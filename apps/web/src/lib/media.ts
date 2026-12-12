import type { ThreadEvent } from "@rigcode/contracts";
import {
  isLocalMediaPath,
  localFileUrl,
  looksLikeRelativeMediaPath,
  normalizeLocalPath,
  resolveAgainstCwd,
} from "./pathify";

export type MediaItem = {
  id: string;
  url: string;
  label: string;
};

const ABS_MEDIA_RE =
  /(~(?:\/[\w.@+-]+)+|\/(?:Users|home|tmp|var|private|opt|Volumes)\/[^\s"'<>\]`)]+\.(?:png|jpe?g|gif|webp|svg))\b/gi;

const REL_MEDIA_RE =
  /(?<!\/|~(?:\/)|[a-z][a-z0-9+.-]*:)(?:\.\.?\/)?(?:[\w.@+-]+\/)+[\w.@+-]+\.(?:png|jpe?g|gif|webp|svg)\b/gi;

const ATTACH_RE = /\/__rig\/attachments\/[0-9a-f-]{36}\.(?:png|jpg|gif|webp|svg)/gi;
const MD_IMG_RE = /!\[[^\]]*]\(([^)\s]+)\)/g;

function pushUnique(out: MediaItem[], seen: Set<string>, item: MediaItem) {
  if (seen.has(item.id)) return;
  seen.add(item.id);
  out.push(item);
}

function itemFromPath(path: string, cwd?: string): MediaItem | null {
  const n = normalizeLocalPath(path.trim());
  if (!n || /\.html?$/i.test(n)) return null;
  if (n.startsWith("/__rig/attachments/")) {
    return { id: n, url: n, label: n.split("/").pop() || n };
  }
  if (!isLocalMediaPath(n) && !looksLikeRelativeMediaPath(n)) return null;
  const rel = looksLikeRelativeMediaPath(n);
  const srcPath = rel ? n : resolveAgainstCwd(n, cwd);
  const url = localFileUrl(rel ? n : srcPath, cwd);
  return { id: url, url, label: n };
}

/** All image/SVG refs in a text blob (paths, markdown images, attachment URLs). */
export function extractMediaFromText(text: string, cwd?: string): MediaItem[] {
  const out: MediaItem[] = [];
  const seen = new Set<string>();

  for (const m of text.matchAll(MD_IMG_RE)) {
    const src = m[1] ?? "";
    if (src.startsWith("/__rig/attachments/") || isLocalMediaPath(src) || looksLikeRelativeMediaPath(src)) {
      const item = itemFromPath(src, cwd);
      if (item) pushUnique(out, seen, item);
    }
  }

  for (const m of text.matchAll(ATTACH_RE)) {
    const item = itemFromPath(m[0]!, cwd);
    if (item) pushUnique(out, seen, item);
  }

  ABS_MEDIA_RE.lastIndex = 0;
  for (const m of text.matchAll(ABS_MEDIA_RE)) {
    const item = itemFromPath(m[1] ?? m[0]!, cwd);
    if (item) pushUnique(out, seen, item);
  }

  REL_MEDIA_RE.lastIndex = 0;
  for (const m of text.matchAll(REL_MEDIA_RE)) {
    const item = itemFromPath(m[0]!, cwd);
    if (item) pushUnique(out, seen, item);
  }

  return out;
}

/** Chronological media gallery for a whole thread. */
export function collectThreadMedia(events: ThreadEvent[], cwd?: string): MediaItem[] {
  const out: MediaItem[] = [];
  const seen = new Set<string>();
  for (const e of events) {
    if (e.type === "user.message") {
      for (const img of e.images ?? []) {
        const url = `/__rig/attachments/${img.id}`;
        pushUnique(out, seen, { id: url, url, label: img.name });
      }
      if (e.text) for (const item of extractMediaFromText(e.text, cwd)) pushUnique(out, seen, item);
    } else if (e.type === "assistant.text" && e.text) {
      for (const item of extractMediaFromText(e.text, cwd)) pushUnique(out, seen, item);
    } else if (e.type === "tool.result" && e.content) {
      for (const item of extractMediaFromText(e.content, cwd)) pushUnique(out, seen, item);
    }
  }
  return out;
}
