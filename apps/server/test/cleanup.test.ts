import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Cleanup, type CleanupDeps, findJunk, within } from "../src/cleanup.js";

const MB = 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;

/** Writes a file of `mb` megabytes so the item clears the size threshold. */
function fill(dir: string, mb = 25) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "blob.bin"), Buffer.alloc(mb * MB, 1));
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...args], {
    stdio: "pipe",
  });

let root: string;
let home: string;
let data: string;
let project: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "rig-cleanup-"));
  home = join(root, "home");
  data = join(home, ".rigcode");
  project = join(home, "code", "app");
  mkdirSync(join(data, "worktrees"), { recursive: true });
  mkdirSync(project, { recursive: true });
  git(project, "init", "-q");
  writeFileSync(join(project, ".gitignore"), "node_modules/\n.next/\n");
  writeFileSync(join(project, "index.js"), "1");
  git(project, "add", ".");
  git(project, "commit", "-qm", "init");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function make(over: Partial<CleanupDeps> = {}) {
  return new Cleanup({
    home,
    dataDir: data,
    worktreeRoot: join(data, "worktrees"),
    platform: "linux",
    projects: () => [{ id: "p1", name: "app", path: project, lastUsedAt: Date.now() - 30 * DAY }],
    worktrees: () => [],
    busyPaths: () => [],
    ...over,
  });
}

describe("findJunk", () => {
  it("finds dependency and build folders without descending into them", () => {
    mkdirSync(join(project, "node_modules", "x", "node_modules"), { recursive: true });
    mkdirSync(join(project, "packages", "a", ".next"), { recursive: true });
    mkdirSync(join(project, "src"), { recursive: true });
    const j = findJunk(project);
    expect(j.deps).toEqual([join(project, "node_modules")]);
    expect(j.build).toEqual([join(project, "packages", "a", ".next")]);
  });
});

describe("within", () => {
  it("compares whole path segments", () => {
    expect(within("/a/b/c", "/a/b")).toBe(true);
    expect(within("/a/b", "/a/b")).toBe(true);
    expect(within("/a/bc", "/a/b")).toBe(false);
    expect(within("/a", "/a/b")).toBe(false);
  });
});

describe("Cleanup", () => {
  it("offers only gitignored build folders, selected when the project is idle", async () => {
    fill(join(project, "node_modules", "dep"));
    fill(join(project, ".next"));
    // Tracked by Git: a source folder that happens to be called build.
    fill(join(project, "build"));
    git(project, "add", "build");
    const scan = await make().scan();
    const deps = scan.items.find((i) => i.id === "deps:p1");
    const build = scan.items.find((i) => i.id === "build:p1");
    expect(deps?.safe).toBe(true);
    expect(deps?.paths).toEqual([join(project, "node_modules")]);
    expect(build?.paths).toEqual([join(project, ".next")]);
    expect(deps?.bytes).toBeGreaterThan(20 * MB);
  });

  it("doesn't preselect a project used recently", async () => {
    fill(join(project, "node_modules", "dep"));
    const scan = await make({
      projects: () => [{ id: "p1", name: "app", path: project, lastUsedAt: Date.now() - DAY }],
    }).scan();
    expect(scan.items.find((i) => i.id === "deps:p1")?.safe).toBe(false);
  });

  it("blocks projects an agent is working in, and refuses to remove them", async () => {
    fill(join(project, "node_modules", "dep"));
    const c = make({ busyPaths: () => [project] });
    const scan = await c.scan();
    expect(scan.items.find((i) => i.id === "deps:p1")?.blocked).toMatch(/agent/);
    const r = await c.run(["deps:p1"]);
    expect(r.removed).toEqual([]);
    expect(existsSync(join(project, "node_modules"))).toBe(true);
  });

  it("blocks the folder Rig runs from", async () => {
    fill(join(project, "node_modules", "dep"));
    const scan = await make({ ownPaths: [join(project, "apps", "server")] }).scan();
    expect(scan.items.find((i) => i.id === "deps:p1")?.blocked).toMatch(/Rig is running/);
  });

  it("removes picked items and keeps the rest", async () => {
    fill(join(project, "node_modules", "dep"));
    fill(join(project, ".next"));
    const c = make();
    await c.scan();
    const r = await c.run(["deps:p1", "nope"]);
    expect(r.removed).toEqual(["deps:p1"]);
    expect(r.failed.map((f) => f.id)).toEqual(["nope"]);
    expect(r.freedBytes).toBeGreaterThan(20 * MB);
    expect(existsSync(join(project, "node_modules"))).toBe(false);
    expect(existsSync(join(project, ".next"))).toBe(true);
    expect(existsSync(join(project, "index.js"))).toBe(true);
  });

  it("empties caches but keeps the cache folder itself", async () => {
    const npm = join(home, ".npm", "_cacache");
    fill(join(npm, "content"));
    const c = make();
    const scan = await c.scan();
    expect(scan.items.find((i) => i.id === "cache:npm cache")?.safe).toBe(true);
    await c.run(["cache:npm cache"]);
    expect(existsSync(npm)).toBe(true);
    expect(existsSync(join(npm, "content"))).toBe(false);
  });

  it("never follows a symlinked folder out of the allowed roots", async () => {
    const outside = join(root, "outside");
    fill(outside);
    mkdirSync(join(home, ".npm"), { recursive: true });
    symlinkSync(outside, join(home, ".npm", "_cacache"));
    const c = make();
    const scan = await c.scan();
    // A symlinked cache isn't offered at all.
    expect(scan.items.some((i) => i.id === "cache:npm cache")).toBe(false);
    expect(existsSync(join(outside, "blob.bin"))).toBe(true);
  });

  it("offers leftover worktrees, keeping ones with changes unselected", async () => {
    const wt = join(data, "worktrees", "old");
    git(project, "worktree", "add", "-q", "-b", "rig/old", wt);
    fill(join(wt, "node_modules"));
    const c = make();
    let item = (await c.scan()).items.find((i) => i.group === "rig");
    expect(item?.title).toMatch(/Leftover worktree old/);
    expect(item?.safe).toBe(true);

    writeFileSync(join(wt, "index.js"), "changed");
    item = (await c.scan()).items.find((i) => i.group === "rig");
    expect(item?.safe).toBe(false);
    expect(item?.detail).toMatch(/1 uncommitted change/);

    await c.run([item?.id ?? ""]);
    expect(existsSync(wt)).toBe(false);
    // The branch stays.
    expect(git(project, "branch", "--list", "rig/old").toString()).toMatch(/rig\/old/);
  });

  it("skips worktrees of threads still in the list", async () => {
    const wt = join(data, "worktrees", "live");
    git(project, "worktree", "add", "-q", "-b", "rig/live", wt);
    fill(join(wt, "node_modules"));
    const scan = await make({
      worktrees: () => [
        { path: wt, branch: "rig/live", threadTitle: "Live", archived: false, lastUsedAt: 0 },
      ],
    }).scan();
    expect(scan.items.some((i) => i.group === "rig")).toBe(false);
  });

  it("removes local models through the model remover", async () => {
    const removed: string[] = [];
    const c = make({
      models: async () => [{ id: "qwen3:8b", sizeBytes: 5 * 1024 * MB }],
      removeModel: async (id) => {
        removed.push(id);
      },
    });
    const scan = await c.scan();
    expect(scan.items.find((i) => i.id === "model:qwen3:8b")?.safe).toBe(false);
    await c.run(["model:qwen3:8b"]);
    expect(removed).toEqual(["qwen3:8b"]);
  });
});
