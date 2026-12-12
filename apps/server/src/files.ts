import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { type ImageRef, type ImageUpload, MAX_IMAGE_BYTES } from "@rigcode/contracts";
import { dataDir } from "./config.js";

const run = promisify(execFile);

// ---------- Images ----------

const EXT: Record<ImageRef["mediaType"], string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

export function attachmentsDir() {
  return join(dataDir(), "attachments");
}

/** File name of a stored image, or null when `id` isn't one Rig made (no path tricks). */
export function attachmentFile(id: string): string | null {
  return /^[0-9a-f-]{36}\.(png|jpg|gif|webp)$/.test(id) ? join(attachmentsDir(), id) : null;
}

/** Saves uploaded images; returns what messages store and the paths agents read. */
export function saveImages(images: ImageUpload[]): { refs: ImageRef[]; paths: string[] } {
  const dir = attachmentsDir();
  mkdirSync(dir, { recursive: true });
  const refs: ImageRef[] = [];
  const paths: string[] = [];
  for (const image of images) {
    const bytes = Buffer.from(image.data, "base64");
    if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`${image.name} is larger than 10 MB`);
    const id = `${randomUUID()}.${EXT[image.mediaType]}`;
    const path = join(dir, id);
    writeFileSync(path, bytes);
    refs.push({ id, name: image.name, mediaType: image.mediaType });
    paths.push(path);
  }
  return { refs, paths };
}

// ---------- File search for @-mentions ----------

const SKIP = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".turbo",
  "target",
  ".venv",
]);
const LIMIT = 20_000;
const cache = new Map<string, { at: number; files: Promise<string[]> }>();

/** Files git knows about (tracked plus untracked, minus ignored); a plain walk outside git. */
async function listFiles(cwd: string): Promise<string[]> {
  try {
    const { stdout } = await run(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      { cwd, maxBuffer: 64 * 1024 * 1024 },
    );
    return stdout.split("\0").filter(Boolean).slice(0, LIMIT);
  } catch {
    const out: string[] = [];
    const walk = (dir: string) => {
      if (out.length >= LIMIT) return;
      let entries: import("node:fs").Dirent[];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (out.length >= LIMIT) return;
        if (e.isDirectory()) {
          if (!SKIP.has(e.name) && !e.name.startsWith(".")) walk(join(dir, e.name));
        } else if (e.isFile()) out.push(relative(cwd, join(dir, e.name)));
      }
    };
    walk(cwd);
    return out;
  }
}

function files(cwd: string) {
  const hit = cache.get(cwd);
  if (hit && Date.now() - hit.at < 10_000) return hit.files;
  const entry = { at: Date.now(), files: listFiles(cwd) };
  cache.set(cwd, entry);
  return entry.files;
}

/**
 * Scores `path` for `query`: every query character must appear in order. Matches in the file
 * name, at word starts and in a row score higher; shorter paths win ties. Exported for tests.
 */
export function score(path: string, query: string): number {
  if (!query) return 1;
  const p = path.toLowerCase();
  const q = query.toLowerCase();
  const nameStart = p.lastIndexOf("/") + 1;
  let s = 0;
  let at = -1;
  for (const ch of q) {
    const i = p.indexOf(ch, at + 1);
    if (i < 0) return 0;
    s += 1;
    if (i === at + 1) s += 2; // consecutive
    if (i >= nameStart) s += 1;
    if (i === 0 || "/._-".includes(p[i - 1] as string)) s += 2;
    at = i;
  }
  if (p.slice(nameStart).startsWith(q)) s += 10;
  return s - path.length / 100;
}

export async function searchFiles(cwd: string, query: string, max = 30): Promise<string[]> {
  const all = await files(cwd);
  const q = query.trim();
  return all
    .map((f) => [f, score(f, q)] as const)
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([f]) => f);
}
