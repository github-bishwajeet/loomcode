import type { ReactNode } from "react";
import { request } from "./connection";
import { showToast } from "../store";

/** Absolute / home paths that should open in Finder. */
const PATH_RE =
  /(^|[\s("'`])(~(?:\/[\w.@+-]+)+|\/(?:Users|home|tmp|var|private|opt|Volumes)\/[^\s"'<>\]`)]+)/g;

/** Project-relative media paths, e.g. public/brand/logo.jpg */
const REL_MEDIA_RE =
  /(^|[\s("'`])(?!\/|~(?:\/|$)|[a-z][a-z0-9+.-]*:)((?:\.\.?\/)?(?:[\w.@+-]+\/)+[\w.@+-]+\.(?:png|jpe?g|gif|webp|svg|html?))\b/gi;

const MEDIA_EXT_RE = /\.(png|jpe?g|gif|webp|svg|html?)$/i;

export function isLocalPath(href: string): boolean {
  if (href.startsWith("file://")) return true;
  if (href.startsWith("/__rig/")) return false;
  return /^(~\/|\/(?:Users|home|tmp|var|private|opt|Volumes)\/)/.test(href);
}

/** Browser URL that streams a local image/SVG/HTML file through the Rig server. */
export function localFileUrl(path: string): string {
  return `/__rig/local-file?path=${encodeURIComponent(normalizeLocalPath(path))}`;
}

export function looksLikeRelativeMediaPath(href: string): boolean {
  const n = normalizeLocalPath(href).replace(/^\.\//, "");
  if (!n || n.startsWith("/") || n.startsWith("~") || /^[a-z][a-z0-9+.-]*:/i.test(n)) return false;
  if (n.includes("://")) return false;
  return n.includes("/") && MEDIA_EXT_RE.test(n);
}

export function isLocalMediaPath(href: string): boolean {
  const n = normalizeLocalPath(href);
  if (!MEDIA_EXT_RE.test(n)) return false;
  if (isLocalPath(n)) return true;
  return looksLikeRelativeMediaPath(n);
}

export function normalizeLocalPath(href: string): string {
  if (href.startsWith("file://")) {
    try {
      return decodeURIComponent(href.replace(/^file:\/\//, ""));
    } catch {
      return href.replace(/^file:\/\//, "");
    }
  }
  return href;
}

/** Turn a project-relative path into an absolute path using the thread cwd. */
export function resolveAgainstCwd(path: string, cwd?: string): string {
  const n = normalizeLocalPath(path);
  if (n.startsWith("~/") || (n.startsWith("/") && !n.startsWith("//"))) return n;
  if (!cwd) return n;
  const stack: string[] = [];
  for (const part of `${cwd.replace(/\/+$/, "")}/${n}`.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return `/${stack.join("/")}`;
}

export async function openLocalPath(path: string) {
  try {
    await request({ type: "path.reveal", path: normalizeLocalPath(path) });
  } catch (err) {
    showToast((err as Error).message);
  }
}

type PathHit = { start: number; end: number; lead: string; path: string };

function pathHits(text: string): PathHit[] {
  const hits: PathHit[] = [];
  for (const re of [PATH_RE, REL_MEDIA_RE]) {
    re.lastIndex = 0;
    for (const match of text.matchAll(re)) {
      const full = match[0] ?? "";
      const path = match[2] ?? "";
      const lead = match[1] ?? "";
      const start = match.index ?? 0;
      hits.push({ start, end: start + full.length, lead, path });
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: PathHit[] = [];
  let lastEnd = 0;
  for (const h of hits) {
    if (h.start < lastEnd) continue;
    out.push(h);
    lastEnd = h.end;
  }
  return out;
}

/** Split plain text into nodes, turning filesystem paths into buttons / media previews. */
export function linkifyPaths(text: string, cwd?: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const hit of pathHits(text)) {
    if (hit.start > last) nodes.push(text.slice(last, hit.start));
    if (hit.lead) nodes.push(hit.lead);
    const abs = resolveAgainstCwd(hit.path, cwd);
    const canPreview =
      isLocalMediaPath(hit.path) &&
      !/\.html?$/i.test(hit.path) &&
      (isLocalPath(abs) || (Boolean(cwd) && looksLikeRelativeMediaPath(hit.path)));
    if (canPreview) {
      nodes.push(
        <button
          key={`m-${i++}-${hit.start}`}
          type="button"
          title={`Open ${hit.path}`}
          className="my-1 inline-block max-w-full"
          onClick={() => void openLocalPath(abs)}
        >
          <img
            src={localFileUrl(abs)}
            alt={hit.path}
            className="max-h-64 max-w-full rounded-lg border object-contain"
          />
        </button>,
      );
    } else {
      nodes.push(
        <button
          key={`p-${i++}-${hit.start}`}
          type="button"
          title={`Open ${hit.path} in Finder`}
          className="break-all text-sky-400 underline decoration-sky-400/40 underline-offset-2 hover:text-sky-300"
          onClick={() => void openLocalPath(abs)}
        >
          {hit.path}
        </button>,
      );
    }
    last = hit.end;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}
