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
  /** Display name (usually the basename). */
  label: string;
  /** Absolute/relative path to open in Finder, when known. */
  revealPath?: string;
};

export function mediaBasename(path: string): string {
  const n = path.replace(/\\/g, "/");
  const base = n.split("/").pop() || n;
  return base || path;
}

const MEDIA_EXT = String.raw`png|jpe?g|gif|webp|svg`;

/** Absolute / home paths, including those under .cursor, /private/tmp, etc. */
const ABS_MEDIA_RE = new RegExp(
  String.raw`(?:~|\/(?:Users|home|tmp|var|private|opt|Volumes))[^\s"'<>\\\]]+\.(?:${MEDIA_EXT})\b`,
  "gi",
);

/** Project-relative paths with at least one directory segment (not mid-absolute-path). */
const REL_MEDIA_RE = new RegExp(
  String.raw`(?<![\w.@+/-]|~|[a-z][a-z0-9+.-]*:)(?:\.\.?\/)?(?:[\w.@+-]+\/)+[\w.@+-]+\.(?:${MEDIA_EXT})\b`,
  "gi",
);

/** Bare filename.jpg — only used with a cwd. */
const BARE_MEDIA_RE = new RegExp(String.raw`(?:^|[\s"'(\`])([\w.@+-]+\.(?:${MEDIA_EXT}))\b`, "gi");

const ATTACH_RE = /\/__rig\/attachments\/[0-9a-f-]{36}\.(?:png|jpg|gif|webp|svg)/gi;
const MD_IMG_RE = /!\[[^\]]*]\(([^)\s]+)\)/g;

/** JSON / tool arg keys that often hold image paths across providers. */
const PATH_KEY_RE = new RegExp(
  String.raw`"(?:path|file_path|filePath|target_file|targetFile|filename|file_name|fileName|outputPath|output_path|savePath|save_path|image_path|imagePath|uri|src)"\s*:\s*"([^"]+\.(?:${MEDIA_EXT}))"`,
  "gi",
);

function pushUnique(out: MediaItem[], seen: Set<string>, item: MediaItem) {
  if (seen.has(item.id)) return;
  seen.add(item.id);
  out.push(item);
}

function itemFromPath(path: string, cwd?: string): MediaItem | null {
  const n = normalizeLocalPath(path.trim().replace(/^['"]|['"]$/g, ""));
  if (!n || /\.html?$/i.test(n)) return null;
  if (n.startsWith("/__rig/attachments/")) {
    return { id: n, url: n, label: mediaBasename(n) };
  }
  // data URLs from some providers
  if (n.startsWith("data:image/")) {
    return { id: n.slice(0, 64), url: n, label: "image" };
  }
  if (n.startsWith("http://") || n.startsWith("https://")) {
    if (!new RegExp(String.raw`\.(?:${MEDIA_EXT})(?:\?|$)`, "i").test(n)) return null;
    return { id: n, url: n, label: mediaBasename(n) };
  }

  // Only images: a Write/Edit tool's file_path is usually code, and a tile for it fails to load.
  if (!new RegExp(String.raw`\.(?:${MEDIA_EXT})$`, "i").test(n.replace(/[?#].*$/, ""))) return null;

  const absLike = n.startsWith("/") || n.startsWith("~/") || n.startsWith("file://");
  const rel = looksLikeRelativeMediaPath(n);
  const bare =
    !absLike &&
    !rel &&
    !n.includes("/") &&
    new RegExp(String.raw`\.(?:${MEDIA_EXT})$`, "i").test(n);

  if (!absLike && !rel && !bare) {
    if (!isLocalMediaPath(n)) return null;
  }
  if (bare && !cwd) return null;

  const revealPath = rel || bare ? resolveAgainstCwd(n, cwd) : resolveAgainstCwd(n, cwd);
  const srcPath = rel || bare ? n : revealPath;
  const url = localFileUrl(rel || bare ? n : srcPath, cwd);
  return { id: url, url, label: mediaBasename(n), revealPath };
}

/** All image/SVG refs in a text blob (paths, JSON fields, markdown, attachments). */
export function extractMediaFromText(text: string, cwd?: string): MediaItem[] {
  if (!text) return [];
  const out: MediaItem[] = [];
  const seen = new Set<string>();

  for (const m of text.matchAll(MD_IMG_RE)) {
    const item = itemFromPath(m[1] ?? "", cwd);
    if (item) pushUnique(out, seen, item);
  }

  for (const m of text.matchAll(ATTACH_RE)) {
    const item = itemFromPath(m[0]!, cwd);
    if (item) pushUnique(out, seen, item);
  }

  PATH_KEY_RE.lastIndex = 0;
  for (const m of text.matchAll(PATH_KEY_RE)) {
    const item = itemFromPath(m[1]!, cwd);
    if (item) pushUnique(out, seen, item);
  }

  ABS_MEDIA_RE.lastIndex = 0;
  for (const m of text.matchAll(ABS_MEDIA_RE)) {
    const item = itemFromPath(m[0]!, cwd);
    if (item) pushUnique(out, seen, item);
  }

  REL_MEDIA_RE.lastIndex = 0;
  for (const m of text.matchAll(REL_MEDIA_RE)) {
    const item = itemFromPath(m[0]!, cwd);
    if (item) pushUnique(out, seen, item);
  }

  if (cwd) {
    BARE_MEDIA_RE.lastIndex = 0;
    for (const m of text.matchAll(BARE_MEDIA_RE)) {
      const item = itemFromPath(m[1]!, cwd);
      if (item) pushUnique(out, seen, item);
    }
  }

  return out;
}

export type ToolStepMedia = {
  input?: Record<string, unknown>;
  result?: { content?: string } | null;
};

/** Media from a tool step (args + result) — covers Cursor Read/generateImage, Claude, etc. */
export function extractMediaFromSteps(steps: ToolStepMedia[], cwd?: string): MediaItem[] {
  const out: MediaItem[] = [];
  const seen = new Set<string>();
  const pathKeys = [
    "file_path",
    "path",
    "filePath",
    "target_file",
    "targetFile",
    "filename",
    "file_name",
    "fileName",
    "outputPath",
    "image_path",
    "imagePath",
  ];

  for (const step of steps) {
    const input = step.input ?? {};
    for (const key of pathKeys) {
      const v = input[key];
      if (typeof v === "string") {
        const item = itemFromPath(v, cwd);
        if (item) pushUnique(out, seen, item);
      }
    }
    // Nested path fields (Cursor generateImage / MCP payloads).
    try {
      for (const item of extractMediaFromText(JSON.stringify(input), cwd))
        pushUnique(out, seen, item);
    } catch {
      /* ignore */
    }
    if (step.result?.content) {
      for (const item of extractMediaFromText(step.result.content, cwd))
        pushUnique(out, seen, item);
    }
  }
  return out;
}

/** Chronological media gallery for a whole thread (every provider surface). */
export function collectThreadMedia(events: ThreadEvent[], cwd?: string): MediaItem[] {
  const out: MediaItem[] = [];
  const seen = new Set<string>();
  for (const e of events) {
    if (e.type === "user.message") {
      for (const img of e.images ?? []) {
        const url = `/__rig/attachments/${img.id}`;
        pushUnique(out, seen, { id: url, url, label: mediaBasename(img.name) });
      }
      if (e.text) for (const item of extractMediaFromText(e.text, cwd)) pushUnique(out, seen, item);
    } else if (e.type === "assistant.text" && e.text) {
      for (const item of extractMediaFromText(e.text, cwd)) pushUnique(out, seen, item);
    } else if (e.type === "tool.call") {
      for (const item of extractMediaFromSteps(
        [{ input: (e.input ?? {}) as Record<string, unknown> }],
        cwd,
      )) {
        pushUnique(out, seen, item);
      }
    } else if (e.type === "tool.result" && e.content) {
      for (const item of extractMediaFromText(e.content, cwd)) pushUnique(out, seen, item);
    }
  }
  return out;
}
