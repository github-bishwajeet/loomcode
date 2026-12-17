import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { githubSetup } from "../src/github.js";
import {
  accountFor,
  ghEnvFor,
  listGitHubAccounts,
  saveAccountChoice,
  setGhRunner,
} from "../src/github-accounts.js";

const STATUS = {
  hosts: {
    "github.com": [
      { state: "success", active: false, host: "github.com", login: "personal" },
      { state: "success", active: true, host: "github.com", login: "work" },
      { state: "failure", active: false, host: "github.com", login: "old" },
    ],
  },
};

describe("GitHub accounts", () => {
  const prev = process.env.RIG_DATA_DIR;
  const calls: string[][] = [];
  beforeEach(() => {
    process.env.RIG_DATA_DIR = mkdtempSync(join(tmpdir(), "rig-gh-"));
    calls.length = 0;
    setGhRunner(async (args) => {
      calls.push(args);
      if (args[1] === "status") return { code: 0, stdout: JSON.stringify(STATUS), stderr: "" };
      if (args[1] === "token")
        return { code: 0, stdout: `tok-${args[args.indexOf("--user") + 1]}\n`, stderr: "" };
      return { code: 1, stdout: "", stderr: "unexpected" };
    });
  });
  afterEach(() => {
    setGhRunner(null);
    if (prev === undefined) delete process.env.RIG_DATA_DIR;
    else process.env.RIG_DATA_DIR = prev;
  });

  it("lists accounts with the active one first", async () => {
    const list = await listGitHubAccounts(true);
    expect(list.map((a) => [a.login, a.active, a.ok])).toEqual([
      ["work", true, true],
      ["personal", false, true],
      ["old", false, false],
    ]);
  });

  it("picks the saved account, then the owner's own, then gh's active one", async () => {
    expect(await accountFor("acme", "app")).toBe("work");
    expect(await accountFor("Personal", "site")).toBe("personal");
    saveAccountChoice("acme", "app", "personal");
    expect(await accountFor("acme", "app")).toBe("personal");
    // A saved account that's signed out is skipped.
    saveAccountChoice("acme", "app", "old");
    expect(await accountFor("acme", "app")).toBe("work");
    saveAccountChoice("acme", "app", null);
    expect(await accountFor("acme", "app")).toBe("work");
  });

  it("passes a token only for accounts that aren't gh's active one", async () => {
    expect(await ghEnvFor("work")).toEqual({});
    expect(await ghEnvFor("personal")).toEqual({ GH_TOKEN: "tok-personal" });
    expect(await ghEnvFor(null)).toEqual({});
  });
});

describe("githubSetup", () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, stdio: "pipe" }).toString();

  it("says when a folder isn't a git repo", async () => {
    const dir = mkdtempSync(join(tmpdir(), "My Project "));
    const s = await githubSetup(dir);
    expect(s).toMatchObject({ repo: null, gitRepo: false, hasCommits: false });
    expect(s.suggestedName).toMatch(/^My-Project-/);
  });

  it("finds GitHub on a remote that isn't called origin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-remote-"));
    git(dir, "init", "-q");
    git(dir, "remote", "add", "origin", "git@gitlab.com:acme/app.git");
    git(dir, "remote", "add", "upstream", "https://github.com/acme/app.git");
    const s = await githubSetup(dir);
    expect(s.repo).toMatchObject({ owner: "acme", repo: "app" });
    expect(s.gitRepo).toBe(true);
  });
});
