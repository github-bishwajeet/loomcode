import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrateLegacyDataDir } from "../src/config.js";

describe("moving data over from Loom", () => {
  const setup = () => {
    const home = mkdtempSync(join(tmpdir(), "rig-home-"));
    return { home, dir: join(home, ".rigcode"), legacy: join(home, ".loomcode") };
  };

  it("moves the folder, renames the database, and links the old path", () => {
    const { dir, legacy } = setup();
    mkdirSync(join(legacy, "worktrees", "t1"), { recursive: true });
    writeFileSync(join(legacy, "loom.db"), "db");
    writeFileSync(join(legacy, "loom.db-wal"), "wal");

    expect(migrateLegacyDataDir(dir, legacy)).toBe(true);
    expect(readFileSync(join(dir, "rig.db"), "utf8")).toBe("db");
    expect(readFileSync(join(dir, "rig.db-wal"), "utf8")).toBe("wal");
    expect(existsSync(join(dir, "loom.db"))).toBe(false);
    // Old absolute worktree paths keep resolving.
    expect(lstatSync(legacy).isSymbolicLink()).toBe(true);
    expect(existsSync(join(legacy, "worktrees", "t1"))).toBe(true);
  });

  it("leaves things alone when Rig already has data or there is nothing to move", () => {
    const a = setup();
    mkdirSync(a.dir);
    mkdirSync(a.legacy);
    expect(migrateLegacyDataDir(a.dir, a.legacy)).toBe(false);
    expect(lstatSync(a.legacy).isDirectory()).toBe(true);

    const b = setup();
    expect(migrateLegacyDataDir(b.dir, b.legacy)).toBe(false);
    expect(existsSync(b.dir)).toBe(false);
  });
});
