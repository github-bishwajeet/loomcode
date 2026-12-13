import { FolderOpen } from "lucide-react";
import type { ReactNode } from "react";
import { request } from "./connection";
import { showToast } from "../store";

/** Absolute / home paths that should open in Finder. */
const PATH_RE =
  /(^|[\s("'`])(~(?:\/[\w.@+-]+)+|\/(?:Users|home|tmp|var|private|opt|Volumes)\/[^\s"'<>\]`)]+)/g;

/** Project-relative media paths, e.g. public/brand/logo.jpg (not mid-absolute-path). */
const REL_MEDIA_RE =
  /(^|[\s("'`])(?!\/|~(?:\/|$)|[a-z][a-z0-9+.-]*:)(?<![\w.@+/-])((?:\.\.?\/)?(?:[\w.@+-]+\/)+[\w.@+-]+\.(?:png|jpe?g|gif|webp|svg|html?))\b/gi;

const MEDIA_EXT_RE = /\.(png|jpe?g|gif|webp|svg|html?)$/i;

export function isLocalPath(href: string): boolean {
  if (href.startsWith("file://")) return true;
  if (href.startsWith("/__rig/")) return false;
  return /^(~\/|\/(?:Users|home|tmp|var|private|opt|Volumes)\/)/.test(href);
}

/** Browser URL that streams a local image/SVG/HTML file through the Rig server. */
export function localFileUrl(path: string, cwd?: string): string {
  const n = normalizeLocalPath(path);
  const params = new URLSearchParams({ path: n });
  // Always send cwd when we have it — helps relative and wrong-cwd absolute lookups.
  if (cwd) params.set("cwd", cwd);
  return `/__rig/local-file?${params}`;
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

export function pathBasename(path: string): string {
  const n = normalizeLocalPath(path).replace(/\\/g, "/");
  return n.split("/").pop() || n;
}

export async function openLocalPath(path: string) {
  try {
    await request({ type: "path.reveal", path: normalizeLocalPath(path) });
  } catch (err) {
    showToast((err as Error).message);
  }
}

/** Compact Finder chip: folder icon + basename only. */
export function PathChip({
  path,
  cwd,
  className,
}: {
  path: string;
  cwd?: string;
  className?: string;
}) {
  const abs = resolveAgainstCwd(path, cwd);
  const name = pathBasename(path);
  return (
    <button
      type="button"
      title={`Open ${path} in Finder`}
      className={
        className ??
        "inline-flex max-w-full items-center gap-1 align-baseline text-sky-400 hover:text-sky-300"
      }
      onClick={() => void openLocalPath(abs)}
    >
      <FolderOpen className="size-3 shrink-0" />
      <span className="truncate">{name}</span>
    </button>
  );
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

/** Split plain text into nodes, turning filesystem paths into Finder chips (basename only). */
export function linkifyPaths(text: string, cwd?: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const hit of pathHits(text)) {
    if (hit.start > last) nodes.push(text.slice(last, hit.start));
    if (hit.lead) nodes.push(hit.lead);
    nodes.push(<PathChip key={`p-${i++}-${hit.start}`} path={hit.path} cwd={cwd} />);
    last = hit.end;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}
