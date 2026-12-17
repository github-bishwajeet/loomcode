import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildPrStacksFromEntries,
  classifyForgeHost,
  classifyForgeUrl,
  listForges,
  listIssues,
  listJiraIssues,
  listLinearIssues,
  listPrStacks,
  listRepos,
  parseForgeRemoteUrl,
  parseGhIssueList,
  parseGhPrList,
  parseJiraSearchIssues,
  parseLinearIssueNodes,
  resolveLinearApiKey,
} from "../src/wave-git.js";

const sh = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

describe("classifyForgeHost", () => {
  it("maps github / gitlab / bitbucket hosts and falls back to other", () => {
    expect(classifyForgeHost("github.com")).toBe("github");
    expect(classifyForgeHost("www.github.com")).toBe("github");
    expect(classifyForgeHost("gitlab.com")).toBe("gitlab");
    expect(classifyForgeHost("gitlab.example.com")).toBe("gitlab");
    expect(classifyForgeHost("bitbucket.org")).toBe("bitbucket");
    expect(classifyForgeHost("bitbucket.example.com")).toBe("bitbucket");
    expect(classifyForgeHost("git.example.com")).toBe("other");
    expect(classifyForgeHost("")).toBe("other");
  });
});

describe("parseForgeRemoteUrl + classifyForgeUrl", () => {
  it("parses https, ssh://, and scp-like URLs for each forge", () => {
    expect(parseForgeRemoteUrl("https://github.com/acme/app.git")).toEqual({
      host: "github.com",
      path: "acme/app.git",
    });
    expect(parseForgeRemoteUrl("https://token@gitlab.com/acme/app")).toEqual({
      host: "gitlab.com",
      path: "acme/app",
    });
    expect(parseForgeRemoteUrl("git@bitbucket.org:acme/app.git\n")).toEqual({
      host: "bitbucket.org",
      path: "acme/app.git",
    });
    expect(parseForgeRemoteUrl("ssh://git@github.com/acme/app.git")).toEqual({
      host: "github.com",
      path: "acme/app.git",
    });
  });

  it("classifies github / gitlab / bitbucket / other with owner and repo", () => {
    expect(classifyForgeUrl("https://github.com/acme/app.git")).toMatchObject({
      kind: "github",
      label: "GitHub",
      host: "github.com",
      owner: "acme",
      repo: "app",
    });
    expect(classifyForgeUrl("git@gitlab.com:group/sub/app.git")).toMatchObject({
      kind: "gitlab",
      label: "GitLab",
      host: "gitlab.com",
      owner: "group/sub",
      repo: "app",
    });
    expect(classifyForgeUrl("https://bitbucket.org/acme/app.git")).toMatchObject({
      kind: "bitbucket",
      label: "Bitbucket",
      host: "bitbucket.org",
      owner: "acme",
      repo: "app",
    });
    expect(classifyForgeUrl("https://git.example.com/acme/app.git")).toMatchObject({
      kind: "other",
      label: "git.example.com",
      host: "git.example.com",
      owner: "acme",
      repo: "app",
    });
  });
});

describe("listForges", () => {
  it("returns implemented:true with empty forges when cwd is missing or has no remotes", async () => {
    expect(await listForges()).toEqual({ forges: [], implemented: true });

    const dir = mkdtempSync(join(tmpdir(), "rig-forge-empty-"));
    sh(dir, "init", "-q");
    expect(await listForges({ cwd: dir })).toEqual({ forges: [], implemented: true });
  });

  it("lists and classifies remotes from a real git checkout", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-forge-"));
    sh(dir, "init", "-q");
    sh(dir, "remote", "add", "origin", "https://github.com/acme/app.git");
    sh(dir, "remote", "add", "gl", "ssh://git@gitlab.com/acme/app.git");
    sh(dir, "remote", "add", "bb", "git@bitbucket.org:acme/app.git");
    sh(dir, "remote", "add", "corp", "https://git.corp.example/team/svc.git");

    const result = await listForges({ cwd: dir });
    expect(result.implemented).toBe(true);
    // origin first, then alphabetical by remote name
    expect(result.forges).toEqual([
      {
        id: "origin",
        kind: "github",
        label: "GitHub",
        host: "github.com",
        owner: "acme",
        repo: "app",
        url: "https://github.com/acme/app.git",
        isOrigin: true,
      },
      {
        id: "bb",
        kind: "bitbucket",
        label: "Bitbucket",
        host: "bitbucket.org",
        owner: "acme",
        repo: "app",
        url: "git@bitbucket.org:acme/app.git",
        isOrigin: false,
      },
      {
        id: "corp",
        kind: "other",
        label: "git.corp.example",
        host: "git.corp.example",
        owner: "team",
        repo: "svc",
        url: "https://git.corp.example/team/svc.git",
        isOrigin: false,
      },
      {
        id: "gl",
        kind: "gitlab",
        label: "GitLab",
        host: "gitlab.com",
        owner: "acme",
        repo: "app",
        url: "ssh://git@gitlab.com/acme/app.git",
        isOrigin: false,
      },
    ]);
  });
});

describe("parseGhIssueList", () => {
  it("maps gh JSON rows to IssueLink and skips bad rows", () => {
    expect(
      parseGhIssueList(
        JSON.stringify([
          {
            number: 42,
            title: "Fix login",
            url: "https://github.com/acme/app/issues/42",
            state: "OPEN",
          },
          {
            number: 7,
            title: "Done",
            url: "https://github.com/acme/app/issues/7",
            state: "CLOSED",
          },
          { title: "no number" },
          { number: 0, title: "invalid" },
        ]),
      ),
    ).toEqual([
      {
        id: "github:acme/app#42",
        tracker: "github",
        key: "#42",
        title: "Fix login",
        url: "https://github.com/acme/app/issues/42",
        state: "open",
      },
      {
        id: "github:acme/app#7",
        tracker: "github",
        key: "#7",
        title: "Done",
        url: "https://github.com/acme/app/issues/7",
        state: "closed",
      },
    ]);
    expect(parseGhIssueList("not-json")).toEqual([]);
    expect(parseGhIssueList("{}")).toEqual([]);
  });
});

describe("resolveLinearApiKey + parseLinearIssueNodes", () => {
  it("prefers LINEAR_API_KEY over RIG_LINEAR_API_KEY and skips blanks", () => {
    expect(resolveLinearApiKey({})).toBeNull();
    expect(resolveLinearApiKey({ LINEAR_API_KEY: "  " })).toBeNull();
    expect(resolveLinearApiKey({ LINEAR_API_KEY: " lin_a ", RIG_LINEAR_API_KEY: "lin_b" })).toBe(
      "lin_a",
    );
    expect(resolveLinearApiKey({ RIG_LINEAR_API_KEY: " lin_b " })).toBe("lin_b");
  });

  it("maps Linear nodes to IssueLink and skips bad rows", () => {
    expect(
      parseLinearIssueNodes([
        {
          id: "uuid-1",
          identifier: "ENG-42",
          title: "Fix login",
          url: "https://linear.app/acme/issue/ENG-42",
          state: { name: "In Progress" },
        },
        { id: "uuid-2", identifier: "ENG-7", title: "Done", url: null, state: { name: "Done" } },
        { title: "no id" },
        null,
      ]),
    ).toEqual([
      {
        id: "linear:ENG-42",
        tracker: "linear",
        key: "ENG-42",
        title: "Fix login",
        url: "https://linear.app/acme/issue/ENG-42",
        state: "In Progress",
      },
      {
        id: "linear:ENG-7",
        tracker: "linear",
        key: "ENG-7",
        title: "Done",
        url: null,
        state: "Done",
      },
    ]);
    expect(parseLinearIssueNodes(null)).toEqual([]);
    expect(parseLinearIssueNodes({})).toEqual([]);
  });
});

describe("listLinearIssues", () => {
  it("returns null when no API key (skip silently)", async () => {
    expect(await listLinearIssues({}, { env: {} })).toBeNull();
    const fetch = vi.fn();
    expect(
      await listLinearIssues({ query: "x" }, { env: { LINEAR_API_KEY: "" }, fetch }),
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("queries Linear GraphQL issues with optional title filter and maps nodes", async () => {
    let seenBody: unknown = null;
    let seenAuth: string | null = null;
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      seenAuth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
      seenBody = JSON.parse(String(init?.body ?? "{}"));
      return {
        ok: true,
        json: async () => ({
          data: {
            issues: {
              nodes: [
                {
                  id: "uuid-1",
                  identifier: "ENG-3",
                  title: "Login flake",
                  url: "https://linear.app/acme/issue/ENG-3",
                  state: { name: "Todo" },
                },
              ],
            },
          },
        }),
      } as Response;
    };

    const result = await listLinearIssues(
      { query: " login " },
      { env: { LINEAR_API_KEY: "lin_test" }, fetch },
    );

    expect(seenAuth).toBe("lin_test");
    expect(seenBody).toMatchObject({
      variables: { first: 50, filter: { title: { containsIgnoreCase: "login" } } },
    });
    expect(String((seenBody as { query: string }).query)).toContain("issues(");
    expect(result).toEqual({
      implemented: true,
      tracker: "linear",
      issues: [
        {
          id: "linear:ENG-3",
          tracker: "linear",
          key: "ENG-3",
          title: "Login flake",
          url: "https://linear.app/acme/issue/ENG-3",
          state: "Todo",
        },
      ],
    });
  });

  it("soft-fails to empty linear on HTTP / GraphQL / network errors", async () => {
    expect(
      await listLinearIssues(
        {},
        {
          env: { RIG_LINEAR_API_KEY: "k" },
          fetch: async () => ({ ok: false, json: async () => ({}) }) as Response,
        },
      ),
    ).toEqual({ issues: [], tracker: "linear", implemented: true });

    expect(
      await listLinearIssues(
        {},
        {
          env: { LINEAR_API_KEY: "k" },
          fetch: async () =>
            ({
              ok: true,
              json: async () => ({ errors: [{ message: "boom" }] }),
            }) as Response,
        },
      ),
    ).toEqual({ issues: [], tracker: "linear", implemented: true });

    expect(
      await listLinearIssues(
        {},
        {
          env: { LINEAR_API_KEY: "k" },
          fetch: async () => {
            throw new Error("network");
          },
        },
      ),
    ).toEqual({ issues: [], tracker: "linear", implemented: true });
  });
});

describe("parseJiraSearchIssues + listJiraIssues", () => {
  it("maps Jira search rows and builds browse URLs", () => {
    expect(
      parseJiraSearchIssues(
        [
          {
            id: "10001",
            key: "PROJ-9",
            fields: { summary: "Flaky test", status: { name: "Open" } },
          },
          { key: "  ", fields: { summary: "bad" } },
        ],
        "https://acme.atlassian.net/",
      ),
    ).toEqual([
      {
        id: "jira:PROJ-9",
        tracker: "jira",
        key: "PROJ-9",
        title: "Flaky test",
        url: "https://acme.atlassian.net/browse/PROJ-9",
        state: "Open",
      },
    ]);
  });

  it("returns null when Jira env incomplete; soft-fails when present but fetch fails", async () => {
    expect(await listJiraIssues({}, { env: { JIRA_API_TOKEN: "t" } })).toBeNull();

    let seenUrl = "";
    const fetch: typeof globalThis.fetch = async (input) => {
      seenUrl = String(input);
      throw new Error("down");
    };
    expect(
      await listJiraIssues(
        { query: 'say "hi"' },
        {
          env: {
            JIRA_API_TOKEN: "tok",
            JIRA_BASE_URL: "https://acme.atlassian.net",
            JIRA_EMAIL: "dev@acme.test",
          },
          fetch,
        },
      ),
    ).toEqual({ issues: [], tracker: "jira", implemented: true });
    expect(seenUrl).toContain("/rest/api/3/search");
    expect(seenUrl).toContain(encodeURIComponent('text ~ "say \\"hi\\"" ORDER BY updated DESC'));
  });
});

describe("listIssues", () => {
  it("returns empty tracker none when cwd missing and no Linear/Jira keys", async () => {
    expect(await listIssues(undefined, { env: {} })).toEqual({
      issues: [],
      tracker: "none",
      implemented: true,
    });

    const dir = mkdtempSync(join(tmpdir(), "rig-issues-gl-"));
    sh(dir, "init", "-q");
    sh(dir, "remote", "add", "origin", "git@gitlab.com:acme/app.git");
    expect(await listIssues({ cwd: dir }, { env: {} })).toEqual({
      issues: [],
      tracker: "none",
      implemented: true,
    });
  });

  it("falls through to tracker none when gh is missing and no Linear/Jira keys", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-issues-nogh-"));
    sh(dir, "init", "-q");
    sh(dir, "remote", "add", "origin", "https://github.com/acme/app.git");

    expect(await listIssues({ cwd: dir }, { resolveGh: () => null, env: {} })).toEqual({
      issues: [],
      tracker: "none",
      implemented: true,
    });
  });

  it("falls through when gh auth fails, then uses Linear when key present", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-issues-auth-"));
    sh(dir, "init", "-q");
    sh(dir, "remote", "add", "origin", "https://github.com/acme/app.git");

    const fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: {
          issues: {
            nodes: [
              {
                id: "u1",
                identifier: "ENG-1",
                title: "From Linear",
                url: "https://linear.app/acme/issue/ENG-1",
                state: { name: "Backlog" },
              },
            ],
          },
        },
      }),
    })) as unknown as typeof globalThis.fetch;

    expect(
      await listIssues(
        { cwd: dir, query: "bug" },
        {
          resolveGh: () => "/usr/bin/gh",
          execGh: async () => ({ code: 1, stdout: "", stderr: "auth required" }),
          env: { LINEAR_API_KEY: "lin_k" },
          fetch,
        },
      ),
    ).toEqual({
      implemented: true,
      tracker: "linear",
      issues: [
        {
          id: "linear:ENG-1",
          tracker: "linear",
          key: "ENG-1",
          title: "From Linear",
          url: "https://linear.app/acme/issue/ENG-1",
          state: "Backlog",
        },
      ],
    });
    expect(fetch).toHaveBeenCalled();
  });

  it("prefers working GitHub over Linear even when Linear key is set", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-issues-prefer-gh-"));
    sh(dir, "init", "-q");
    sh(dir, "remote", "add", "origin", "https://github.com/acme/app.git");

    const fetch = vi.fn();
    const result = await listIssues(
      { cwd: dir, query: " login " },
      {
        resolveGh: () => "/mock/gh",
        execGh: async (_bin, args, cwd) => {
          expect(cwd).toBe(dir);
          expect(args).toContain("--search");
          return {
            code: 0,
            stdout: JSON.stringify([
              {
                number: 3,
                title: "Login flake",
                url: "https://github.com/acme/app/issues/3",
                state: "OPEN",
              },
            ]),
            stderr: "",
          };
        },
        env: { LINEAR_API_KEY: "lin_should_not_run" },
        fetch,
      },
    );

    expect(fetch).not.toHaveBeenCalled();
    expect(result.tracker).toBe("github");
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.key).toBe("#3");
  });

  it("returns IssueLink[] from mocked gh issue list and passes search query", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-issues-ok-"));
    sh(dir, "init", "-q");
    sh(dir, "remote", "add", "origin", "https://github.com/acme/app.git");

    let seenArgs: string[] | null = null;
    const result = await listIssues(
      { cwd: dir, query: " login " },
      {
        resolveGh: () => "/mock/gh",
        env: {},
        execGh: async (_bin, args, cwd) => {
          expect(cwd).toBe(dir);
          seenArgs = args;
          return {
            code: 0,
            stdout: JSON.stringify([
              {
                number: 3,
                title: "Login flake",
                url: "https://github.com/acme/app/issues/3",
                state: "OPEN",
              },
            ]),
            stderr: "",
          };
        },
      },
    );

    expect(seenArgs).toEqual([
      "issue",
      "list",
      "--json",
      "number,title,url,state",
      "--limit",
      "50",
      "--repo",
      "acme/app",
      "--search",
      "login",
    ]);
    expect(result).toEqual({
      implemented: true,
      tracker: "github",
      issues: [
        {
          id: "github:acme/app#3",
          tracker: "github",
          key: "#3",
          title: "Login flake",
          url: "https://github.com/acme/app/issues/3",
          state: "open",
        },
      ],
    });
  });

  it("uses Linear without a git cwd when API key is set", async () => {
    const fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: { issues: { nodes: [{ id: "u", identifier: "ENG-9", title: "Solo", url: null }] } },
      }),
    })) as unknown as typeof globalThis.fetch;

    const result = await listIssues(
      { query: "ENG" },
      { env: { RIG_LINEAR_API_KEY: "rig_lin" }, fetch },
    );
    expect(result.tracker).toBe("linear");
    expect(result.issues[0]?.key).toBe("ENG-9");
    expect(fetch).toHaveBeenCalled();
  });
});

describe("parseGhPrList + buildPrStacksFromEntries", () => {
  it("maps gh PR JSON and skips rows without headRefName", () => {
    expect(
      parseGhPrList(
        JSON.stringify([
          {
            number: 10,
            title: "Base feature",
            url: "https://github.com/acme/app/pull/10",
            headRefName: "feat/a",
            baseRefName: "main",
            state: "OPEN",
            isDraft: false,
          },
          {
            number: 11,
            title: "Stacked",
            url: "https://github.com/acme/app/pull/11",
            headRefName: "feat/a-2",
            baseRefName: "feat/a",
            state: "OPEN",
            isDraft: true,
          },
          { number: 12, title: "no head", baseRefName: "main", state: "OPEN" },
        ]),
      ),
    ).toEqual([
      {
        number: 10,
        branch: "feat/a",
        title: "Base feature",
        url: "https://github.com/acme/app/pull/10",
        base: "main",
        state: "open",
      },
      {
        number: 11,
        branch: "feat/a-2",
        title: "Stacked",
        url: "https://github.com/acme/app/pull/11",
        base: "feat/a",
        state: "draft",
      },
    ]);
    expect(parseGhPrList("not-json")).toEqual([]);
    expect(parseGhPrList("{}")).toEqual([]);
  });

  it("builds stacks only for base→head chains of length ≥ 2", () => {
    const entries = parseGhPrList(
      JSON.stringify([
        {
          number: 1,
          title: "Alone",
          url: "https://github.com/acme/app/pull/1",
          headRefName: "solo",
          baseRefName: "main",
          state: "OPEN",
        },
        {
          number: 2,
          title: "Stack bottom",
          url: "https://github.com/acme/app/pull/2",
          headRefName: "stack/1",
          baseRefName: "main",
          state: "OPEN",
        },
        {
          number: 3,
          title: "Stack mid",
          url: "https://github.com/acme/app/pull/3",
          headRefName: "stack/2",
          baseRefName: "stack/1",
          state: "OPEN",
        },
        {
          number: 4,
          title: "Stack top",
          url: "https://github.com/acme/app/pull/4",
          headRefName: "stack/3",
          baseRefName: "stack/2",
          state: "OPEN",
          isDraft: true,
        },
        {
          number: 5,
          title: "Other stack",
          url: "https://github.com/acme/app/pull/5",
          headRefName: "other/1",
          baseRefName: "develop",
          state: "OPEN",
        },
        {
          number: 6,
          title: "Other top",
          url: "https://github.com/acme/app/pull/6",
          headRefName: "other/2",
          baseRefName: "other/1",
          state: "OPEN",
        },
      ]),
    );

    const stacks = buildPrStacksFromEntries(entries, { projectId: "p1", forge: "github" });
    expect(stacks).toHaveLength(2);
    expect(stacks[0]).toMatchObject({
      id: "stack:2→3→4",
      label: "#2→#4",
      projectId: "p1",
      forge: "github",
    });
    expect(stacks[0]!.entries.map((e) => e.number)).toEqual([2, 3, 4]);
    expect(stacks[0]!.entries[2]!.state).toBe("draft");
    expect(stacks[1]).toMatchObject({
      id: "stack:5→6",
      label: "#5→#6",
    });
    expect(stacks[1]!.entries.map((e) => e.branch)).toEqual(["other/1", "other/2"]);
  });
});

describe("listPrStacks", () => {
  it("returns empty implemented:true when cwd missing or origin is not GitHub", async () => {
    expect(await listPrStacks()).toEqual({ stacks: [], implemented: true });

    const dir = mkdtempSync(join(tmpdir(), "rig-prstack-gl-"));
    sh(dir, "init", "-q");
    sh(dir, "remote", "add", "origin", "git@gitlab.com:acme/app.git");
    expect(await listPrStacks({ cwd: dir })).toEqual({ stacks: [], implemented: true });
  });

  it("soft-fails when gh is missing or exits non-zero", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-prstack-soft-"));
    sh(dir, "init", "-q");
    sh(dir, "remote", "add", "origin", "https://github.com/acme/app.git");

    expect(await listPrStacks({ cwd: dir }, { resolveGh: () => null })).toEqual({
      stacks: [],
      implemented: true,
    });

    expect(
      await listPrStacks(
        { cwd: dir },
        {
          resolveGh: () => "/usr/bin/gh",
          execGh: async () => ({ code: 1, stdout: "", stderr: "auth required" }),
        },
      ),
    ).toEqual({ stacks: [], implemented: true });
  });

  it("returns stacks from mocked gh pr list JSON", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-prstack-ok-"));
    sh(dir, "init", "-q");
    sh(dir, "remote", "add", "origin", "https://github.com/acme/app.git");

    let seenArgs: string[] | null = null;
    const result = await listPrStacks(
      { cwd: dir, projectId: "proj-1" },
      {
        resolveGh: () => "/mock/gh",
        execGh: async (_bin, args, cwd) => {
          expect(cwd).toBe(dir);
          seenArgs = args;
          return {
            code: 0,
            stdout: JSON.stringify([
              {
                number: 10,
                title: "Layer 1",
                url: "https://github.com/acme/app/pull/10",
                headRefName: "feat/base",
                baseRefName: "main",
                state: "OPEN",
                isDraft: false,
              },
              {
                number: 11,
                title: "Layer 2",
                url: "https://github.com/acme/app/pull/11",
                headRefName: "feat/top",
                baseRefName: "feat/base",
                state: "OPEN",
                isDraft: false,
              },
            ]),
            stderr: "",
          };
        },
      },
    );

    expect(seenArgs).toEqual([
      "pr",
      "list",
      "--state",
      "open",
      "--json",
      "number,title,url,headRefName,baseRefName,state,isDraft",
      "--limit",
      "100",
      "--repo",
      "acme/app",
    ]);
    expect(result.implemented).toBe(true);
    expect(result.stacks).toHaveLength(1);
    expect(result.stacks[0]).toEqual({
      id: "stack:10→11",
      label: "#10→#11",
      projectId: "proj-1",
      forge: "github",
      entries: [
        {
          number: 10,
          branch: "feat/base",
          title: "Layer 1",
          url: "https://github.com/acme/app/pull/10",
          base: "main",
          state: "open",
        },
        {
          number: 11,
          branch: "feat/top",
          title: "Layer 2",
          url: "https://github.com/acme/app/pull/11",
          base: "feat/base",
          state: "open",
        },
      ],
    });
  });
});

describe("listRepos", () => {
  it("soft-fails with empty workspaces when no projects are open", () => {
    expect(listRepos()).toEqual({ workspaces: [], implemented: true });
    expect(listRepos({ projects: [] })).toEqual({ workspaces: [], implemented: true });
  });

  it("builds one Rig projects workspace with a root per Store project", () => {
    const result = listRepos({
      projects: [
        { id: "p1", name: "app", path: "/Users/me/app" },
        { id: "p2", name: "lib", path: "/Users/me/lib" },
      ],
    });

    expect(result).toEqual({
      implemented: true,
      workspaces: [
        {
          id: "rig-projects",
          label: "Rig projects",
          roots: [
            {
              id: "p1",
              path: "/Users/me/app",
              label: "app",
              projectId: "p1",
              online: null,
            },
            {
              id: "p2",
              path: "/Users/me/lib",
              label: "lib",
              projectId: "p2",
              online: null,
            },
          ],
        },
      ],
    });
  });
});
