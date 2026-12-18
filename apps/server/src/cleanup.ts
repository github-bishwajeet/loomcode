/**
 * Clean up: finds disk space that can be freed without losing work, and removes only what the
 * user picks. Everything it offers is rebuilt on demand: worktrees of finished threads (their
 * branches stay), gitignored build output and dependencies in Rig's projects, package manager
 * and Xcode caches, the Trash, and local models. It never touches anything outside the home
 * folder, Rig's data folder or Rig's projects, and re-checks every path before removing it.
 */
import { execFile } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statfsSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { CleanupGroup, CleanupItem, CleanupResult, CleanupScan } from "@rigcode/contracts";

const run = promisify(execFile);
const DAY = 24 * 60 * 60 * 1000;
const MB = 1024 ** 2;
/** Projects untouched this long have their dependencies and build output selected by default. */
export const IDLE_DAYS = 14;
/** Items smaller than this aren't worth a row. */
const MIN_BYTES = 20 * MB;

export interface CleanupProject {
  id: string;
  name: string;
  path: string;
  /** Last thread activity in Rig for this project, if any. */
  lastUsedAt: number | null;
}

export interface CleanupWorktree {
  path: string;
  branch: string;
  threadTitle: string;
  archived: boolean;
  lastUsedAt: number;
}

export interface CleanupModel {
  id: string;
  sizeBytes: number;
}

export interface CleanupDeps {
  home?: string;
  dataDir: string;
  worktreeRoot: string;
  projects: () => CleanupProject[];
  /** Worktrees of threads that still exist. */
  worktrees: () => CleanupWorktree[];
  /** Folders an agent is working in right now. */
  busyPaths: () => string[];
  models?: () => Promise<CleanupModel[]>;
  removeModel?: (id: string) => Promise<void>;
  /** Folders Rig itself runs from, never removed (a dev checkout's node_modules, say). */
  ownPaths?: string[];
  platform?: NodeJS.Platform;
  now?: () => number;
}

/** How to remove an item, kept on the server so the UI can only refer to it by id. */
type Action =
  | { kind: "paths"; paths: string[] }
  | { kind: "children"; dir: string }
  | { kind: "worktree"; path: string }
  | { kind: "model"; id: string };

type Found = CleanupItem & { action: Action };

/** Folder names that are always rebuilt by a tool: dependencies and build output. */
const DEPENDENCY_DIRS = new Set(["node_modules", ".venv", "venv", "Pods", "vendor"]);
const BUILD_DIRS = new Set([
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".parcel-cache",
  ".expo",
  ".angular",
  ".docusaurus",
  ".output",
  ".vercel",
  ".wrangler",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  ".gradle",
  ".cxx",
  "DerivedData",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
]);
const SKIP_DIRS = new Set([".git", ".hg", ".svn"]);
const MAX_DEPTH = 5;

/** Well-known caches that their tools refill on the next install or build. */
function cacheDirs(home: string, platform: NodeJS.Platform) {
  const mac = platform === "darwin";
  const lib = (p: string) => join(home, "Library", p);
  const xdg = process.env.XDG_CACHE_HOME || join(home, ".cache");
  const local = process.env.LOCALAPPDATA || join(home, "AppData", "Local");
  const caches = mac ? lib("Caches") : platform === "win32" ? local : xdg;
  const list: { name: string; path: string; safe: boolean; detail: string }[] = [
    {
      name: "npm cache",
      path: platform === "win32" ? join(local, "npm-cache") : join(home, ".npm", "_cacache"),
      safe: true,
      detail: "Packages npm downloaded before. npm downloads them again when it needs them.",
    },
    {
      name: "Bun cache",
      path: join(home, ".bun", "install", "cache"),
      safe: true,
      detail: "Packages Bun downloaded before. Bun downloads them again when it needs them.",
    },
    {
      name: "Yarn cache",
      path: mac ? lib("Caches/Yarn") : join(caches, "yarn"),
      safe: true,
      detail: "Packages Yarn downloaded before. Yarn downloads them again when it needs them.",
    },
    {
      name: "pnpm store",
      path: mac
        ? lib("pnpm/store")
        : platform === "win32"
          ? join(local, "pnpm", "store")
          : join(home, ".local", "share", "pnpm", "store"),
      safe: false,
      detail:
        "Packages pnpm shares between projects. Projects keep working; the next install downloads them again.",
    },
    {
      name: "pip cache",
      path: mac ? lib("Caches/pip") : join(caches, "pip"),
      safe: true,
      detail: "Python packages pip downloaded before.",
    },
    {
      name: "uv cache",
      path: mac ? join(home, ".cache", "uv") : join(caches, "uv"),
      safe: true,
      detail: "Python packages uv downloaded before.",
    },
    {
      name: "Go build cache",
      path: mac ? lib("Caches/go-build") : join(caches, "go-build"),
      safe: true,
      detail: "Compiled Go packages. Go rebuilds them on the next build.",
    },
    {
      name: "Cargo download cache",
      path: join(home, ".cargo", "registry", "cache"),
      safe: true,
      detail: "Rust crates Cargo downloaded before.",
    },
    {
      name: "Gradle caches",
      path: join(home, ".gradle", "caches"),
      safe: true,
      detail: "Android and Java build caches. The next Gradle build downloads what it needs.",
    },
    {
      name: "Playwright browsers",
      path: mac ? lib("Caches/ms-playwright") : join(caches, "ms-playwright"),
      safe: false,
      detail: "Browsers for Playwright tests. Run `npx playwright install` to get them back.",
    },
    {
      name: "Electron downloads",
      path: join(caches, "electron"),
      safe: true,
      detail: "Electron builds downloaded for apps you built.",
    },
    {
      name: "electron-builder cache",
      path: join(caches, "electron-builder"),
      safe: true,
      detail: "Tools electron-builder downloaded to package apps.",
    },
  ];
  if (mac)
    list.push(
      {
        name: "Homebrew downloads",
        path: lib("Caches/Homebrew"),
        safe: true,
        detail: "Installers Homebrew already used. Installed apps aren't affected.",
      },
      {
        name: "CocoaPods cache",
        path: lib("Caches/CocoaPods"),
        safe: true,
        detail: "Pods downloaded before. `pod install` downloads them again.",
      },
      {
        name: "Xcode DerivedData",
        path: lib("Developer/Xcode/DerivedData"),
        safe: true,
        detail: "Xcode's build output and indexes. Xcode rebuilds them; the first build is slower.",
      },
      {
        name: "Xcode device support",
        path: lib("Developer/Xcode/iOS DeviceSupport"),
        safe: false,
        detail:
          "Debug files for iPhones you connected. Xcode copies them again the next time you connect one.",
      },
      {
        name: "Simulator caches",
        path: lib("Developer/CoreSimulator/Caches"),
        safe: true,
        detail: "Caches of the iOS simulators. Your simulators and their apps stay.",
      },
    );
  return list;
}

/** Size of a folder in bytes: `du` where it exists (fast), a walk otherwise. */
export async function sizeOf(path: string, platform = process.platform): Promise<number> {
  if (platform !== "win32") {
    try {
      const { stdout } = await run("du", ["-sk", path], { timeout: 60_000, maxBuffer: MB });
      const kb = Number(stdout.trim().split(/\s+/)[0]);
      if (Number.isFinite(kb)) return kb * 1024;
    } catch (err) {
      // du still prints a total when some files can't be read.
      const out = (err as { stdout?: string }).stdout ?? "";
      const kb = Number(out.trim().split("\n").pop()?.split(/\s+/)[0]);
      if (Number.isFinite(kb) && kb > 0) return kb * 1024;
    }
  }
  return walkSize(path);
}

function walkSize(path: string): number {
  let total = 0;
  const stack = [path];
  let budget = 400_000;
  while (stack.length && budget-- > 0) {
    const dir = stack.pop() as string;
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile())
        try {
          total += lstatSync(p).size;
        } catch {}
    }
  }
  return total;
}

/** Runs `fn` over `items` with at most `n` at a time. */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k] as T);
      }
    }),
  );
  return out;
}

const isDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** Resolves symlinks, also for paths that don't exist yet (through their nearest parent). */
const real = (p: string): string => {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    const parent = dirname(abs);
    return parent === abs ? abs : join(real(parent), basename(abs));
  }
};

/** True when `child` is `parent` or inside it. */
export function within(child: string, parent: string): boolean {
  const r = relative(parent, child);
  return r === "" || (!r.startsWith("..") && !r.startsWith(sep) && !/^[a-z]:/i.test(r));
}

/** Dependency and build folders in a project, without descending into them. */
export function findJunk(root: string): { deps: string[]; build: string[] } {
  const deps: string[] = [];
  const build: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue;
      const p = join(dir, e.name);
      if (DEPENDENCY_DIRS.has(e.name)) deps.push(p);
      else if (BUILD_DIRS.has(e.name)) build.push(p);
      else if (depth < MAX_DEPTH) walk(p, depth + 1);
    }
  };
  walk(root, 0);
  return { deps, build };
}

/** Keeps only folders Git ignores, so source folders that happen to be called `build` stay. */
async function ignoredOnly(repo: string, paths: string[]): Promise<string[]> {
  if (!paths.length) return [];
  if (!existsSync(join(repo, ".git"))) {
    // Not a Git repo: only folders that can't be anything but generated.
    return paths.filter((p) => ["node_modules", ".next", ".turbo", ".venv"].includes(basename(p)));
  }
  try {
    const rels = paths.map((p) => relative(repo, p));
    const { stdout } = await run("git", ["-C", repo, "check-ignore", "--", ...rels], {
      timeout: 15_000,
      maxBuffer: 4 * MB,
    });
    const ignored = new Set(stdout.split("\n").filter(Boolean));
    return paths.filter((p) => ignored.has(relative(repo, p)));
  } catch (err) {
    // Exit code 1 means none of them are ignored.
    const out = (err as { stdout?: string }).stdout ?? "";
    const ignored = new Set(out.split("\n").filter(Boolean));
    return paths.filter((p) => ignored.has(relative(repo, p)));
  }
}

/** Uncommitted changes in a worktree, or null when Git can't tell. */
async function dirtyCount(path: string): Promise<number | null> {
  try {
    const { stdout } = await run("git", ["-C", path, "status", "--porcelain"], {
      timeout: 15_000,
      maxBuffer: 8 * MB,
    });
    return stdout.split("\n").filter(Boolean).length;
  } catch {
    return null;
  }
}

/** The main repository a worktree belongs to, from its `.git` file. */
function worktreeRepo(path: string): string | null {
  try {
    const m = readFileSync(join(path, ".git"), "utf8").match(/^gitdir:\s*(.+)$/m);
    const gitdir = m?.[1]?.trim();
    if (!gitdir) return null;
    // <repo>/.git/worktrees/<name>
    return dirname(dirname(dirname(resolve(path, gitdir))));
  } catch {
    return null;
  }
}

const ago = (ms: number) => {
  const d = Math.floor(ms / DAY);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export class Cleanup {
  private last = new Map<string, Found>();
  private scanning: Promise<CleanupScan> | null = null;

  constructor(private deps: CleanupDeps) {}

  private get home() {
    return this.deps.home ?? homedir();
  }

  private get platform() {
    return this.deps.platform ?? process.platform;
  }

  private now() {
    return this.deps.now?.() ?? Date.now();
  }

  /** Concurrent callers share one scan. */
  scan(): Promise<CleanupScan> {
    this.scanning ??= this.doScan().finally(() => {
      this.scanning = null;
    });
    return this.scanning;
  }

  private busy(path: string): string | null {
    const p = real(path);
    for (const b of this.deps.busyPaths())
      if (within(real(b), p) || within(p, real(b))) return "An agent is working here right now.";
    for (const own of this.deps.ownPaths ?? [])
      if (within(real(own), p) || within(p, real(own))) return "Rig is running from this folder.";
    return null;
  }

  private async doScan(): Promise<CleanupScan> {
    const found = (
      await Promise.all([this.worktrees(), this.projects(), this.caches(), this.trash()])
    ).flat();
    for (const m of await this.models()) found.push(m);
    const items = found
      .filter((f) => f.bytes >= MIN_BYTES || f.group === "models")
      .sort((a, b) => b.bytes - a.bytes);
    this.last = new Map(items.map((i) => [i.id, i]));
    return {
      at: this.now(),
      platform: this.platform,
      disk: this.disk(),
      items: items.map(({ action: _action, ...item }) => item),
    };
  }

  private disk() {
    try {
      const s = statfsSync(this.home);
      return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
    } catch {
      return { freeBytes: 0, totalBytes: 0 };
    }
  }

  /** Worktrees of archived threads and leftovers of deleted ones. Branches always stay. */
  private async worktrees(): Promise<Found[]> {
    const root = this.deps.worktreeRoot;
    // A worktree can belong to several threads (a branch shares its source's): in use if any is.
    const known = new Map<string, ReturnType<CleanupDeps["worktrees"]>[number]>();
    for (const w of this.deps.worktrees()) {
      const key = real(w.path);
      const seen = known.get(key);
      if (!seen || (seen.archived && !w.archived)) known.set(key, w);
    }
    let names: string[] = [];
    try {
      names = readdirSync(root).filter((n) => isDir(join(root, n)));
    } catch {
      return [];
    }
    const out = await pool(names, 4, async (name): Promise<Found | null> => {
      const path = join(root, name);
      const w = known.get(real(path));
      // Worktrees of threads still in the list are in use.
      if (w && !w.archived) return null;
      const [bytes, dirty] = await Promise.all([sizeOf(path, this.platform), dirtyCount(path)]);
      const changes =
        dirty === null
          ? " Git couldn't read it, so check it first."
          : dirty > 0
            ? ` It has ${plural(dirty, "uncommitted change")}, which would be lost.`
            : "";
      return {
        id: `worktree:${path}`,
        group: "rig",
        title: w ? `Worktree of “${w.threadTitle}”` : `Leftover worktree ${name}`,
        detail: w
          ? `The thread is archived. Its branch ${w.branch} stays, and Rig recreates the folder if you open the thread again.${changes}`
          : `Its thread was deleted, but the folder was kept. The branch stays in the repository.${changes}`,
        paths: [path],
        bytes,
        safe: dirty === 0,
        lastUsedAt: w?.lastUsedAt ?? null,
        blocked: this.busy(path),
        action: { kind: "worktree", path },
      };
    });
    return out.filter((f): f is Found => f !== null);
  }

  /** Gitignored dependencies and build output in Rig's projects. */
  private async projects(): Promise<Found[]> {
    const now = this.now();
    const out: Found[] = [];
    const projects = this.deps.projects().filter((p) => isDir(p.path));
    const scanned = await pool(projects, 3, async (p) => {
      const junk = findJunk(p.path);
      const [deps, build] = await Promise.all([
        ignoredOnly(p.path, junk.deps),
        ignoredOnly(p.path, junk.build),
      ]);
      const sizes = await pool([...deps, ...build], 4, (d) => sizeOf(d, this.platform));
      return { p, deps, build, sizes };
    });
    for (const { p, deps, build, sizes } of scanned) {
      const idle = p.lastUsedAt === null || now - p.lastUsedAt >= IDLE_DAYS * DAY;
      const used = p.lastUsedAt === null ? "" : ` Last used in Rig ${ago(now - p.lastUsedAt)}.`;
      const blocked = this.busy(p.path);
      const sum = (list: string[], from: number) =>
        list.reduce((n, _d, i) => n + (sizes[from + i] ?? 0), 0);
      const names = (list: string[]) => {
        const counts = new Map<string, number>();
        for (const d of list) counts.set(basename(d), (counts.get(basename(d)) ?? 0) + 1);
        return [...counts]
          .map(([n, c]) => (c > 1 ? `${c} ${n}` : n))
          .slice(0, 4)
          .join(", ");
      };
      if (deps.length)
        out.push({
          id: `deps:${p.id}`,
          group: "projects",
          title: `${p.name}: dependencies`,
          detail: `${names(deps)}. Run the project's install command (like \`npm install\`) to get them back.${used}`,
          paths: deps,
          bytes: sum(deps, 0),
          safe: idle,
          lastUsedAt: p.lastUsedAt,
          blocked,
          action: { kind: "paths", paths: deps },
        });
      if (build.length)
        out.push({
          id: `build:${p.id}`,
          group: "projects",
          title: `${p.name}: build output`,
          detail: `${names(build)}. Ignored by Git and rebuilt by the next build.${used}`,
          paths: build,
          bytes: sum(build, deps.length),
          safe: idle,
          lastUsedAt: p.lastUsedAt,
          blocked,
          action: { kind: "paths", paths: build },
        });
    }
    return out;
  }

  private async caches(): Promise<Found[]> {
    const list = cacheDirs(this.home, this.platform).filter((c) => isDir(c.path));
    return pool(list, 4, async (c) => ({
      id: `cache:${c.name}`,
      group: "caches" as CleanupGroup,
      title: c.name,
      detail: c.detail,
      paths: [c.path],
      bytes: await sizeOf(c.path, this.platform),
      safe: c.safe,
      lastUsedAt: null,
      blocked: null,
      action: { kind: "children", dir: c.path } as Action,
    }));
  }

  private async trash(): Promise<Found[]> {
    if (this.platform !== "darwin") return [];
    const dir = join(this.home, ".Trash");
    try {
      // macOS only lets apps with Full Disk Access read the Trash.
      readdirSync(dir);
    } catch {
      return [];
    }
    return [
      {
        id: "trash",
        group: "trash",
        title: "Trash",
        detail: "Files you already moved to the Trash. Emptying it can't be undone.",
        paths: [dir],
        bytes: await sizeOf(dir, this.platform),
        safe: false,
        lastUsedAt: null,
        blocked: null,
        action: { kind: "children", dir },
      },
    ];
  }

  private async models(): Promise<Found[]> {
    const list = (await this.deps.models?.().catch(() => [])) ?? [];
    return list.map((m) => ({
      id: `model:${m.id}`,
      group: "models",
      title: `Local model ${m.id}`,
      detail: "Download it again from Local models if you need it later.",
      paths: [],
      bytes: m.sizeBytes,
      safe: false,
      lastUsedAt: null,
      blocked: null,
      action: { kind: "model", id: m.id },
    }));
  }

  /** Folders Clean up may remove from: the home folder, Rig's data and Rig's projects. */
  private allowed(path: string): boolean {
    // Never a symlink: removing it could reach outside these folders.
    try {
      if (lstatSync(path).isSymbolicLink()) return false;
    } catch {
      return false;
    }
    // Compare real paths, so a symlinked parent can't lead outside either.
    const p = real(path);
    const home = real(this.home);
    if (p === home || p === real(this.deps.dataDir)) return false;
    const roots = [home, this.deps.dataDir, ...this.deps.projects().map((x) => x.path)].map(real);
    return roots.some((r) => within(p, r) && p !== r);
  }

  async run(ids: string[]): Promise<CleanupResult> {
    let freed = 0;
    const removed: string[] = [];
    const failed: { id: string; error: string }[] = [];
    for (const id of ids) {
      const item = this.last.get(id);
      if (!item) {
        failed.push({ id, error: "Scan again; this item is out of date." });
        continue;
      }
      const blocked = item.paths.map((p) => this.busy(p)).find(Boolean) ?? null;
      if (blocked) {
        failed.push({ id, error: blocked });
        continue;
      }
      try {
        await this.remove(item.action);
        freed += item.bytes;
        removed.push(id);
        this.last.delete(id);
      } catch (err) {
        failed.push({ id, error: (err as Error).message });
      }
    }
    const scan = await this.scan();
    return { freedBytes: freed, removed, failed, scan };
  }

  private async remove(a: Action): Promise<void> {
    const guard = (p: string) => {
      if (!this.allowed(p)) throw new Error(`Rig won't remove ${p}.`);
    };
    switch (a.kind) {
      case "paths":
        for (const p of a.paths) {
          if (!existsSync(p)) continue;
          guard(p);
          await rm(p, { recursive: true, force: true, maxRetries: 2 });
        }
        return;
      case "children": {
        if (!existsSync(a.dir)) return;
        guard(a.dir);
        // Keep the folder itself: tools and Finder expect it to exist.
        for (const name of readdirSync(a.dir))
          await rm(join(a.dir, name), { recursive: true, force: true, maxRetries: 2 });
        return;
      }
      case "worktree": {
        if (!within(resolve(a.path), resolve(this.deps.worktreeRoot)))
          throw new Error(`Rig won't remove ${a.path}.`);
        if (!existsSync(a.path)) return;
        guard(a.path);
        const repo = worktreeRepo(a.path);
        if (repo && existsSync(repo)) {
          try {
            await run("git", ["-C", repo, "worktree", "remove", "--force", a.path], {
              timeout: 60_000,
            });
            return;
          } catch {}
        }
        await rm(a.path, { recursive: true, force: true, maxRetries: 2 });
        if (repo && existsSync(repo))
          await run("git", ["-C", repo, "worktree", "prune"], { timeout: 30_000 }).catch(() => {});
        return;
      }
      case "model":
        if (!this.deps.removeModel) throw new Error("Local models aren't available.");
        await this.deps.removeModel(a.id);
        return;
    }
  }
}
