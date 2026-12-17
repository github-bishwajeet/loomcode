import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bitbucketDeleteBranches,
  bitbucketMergeMethods,
  bitbucketMergePr,
  bitbucketOverview,
} from "../src/bitbucket.js";
import { sortForgeOverview } from "../src/forge-overview.js";
import {
  gitlabCloseMr,
  gitlabMergeMethods,
  gitlabMergeMr,
  gitlabOverview,
  type Runner,
} from "../src/gitlab.js";
import { configureIssueTrackers, getIssueTrackersStatus } from "../src/issue-trackers.js";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

describe("sortForgeOverview", () => {
  const base = {
    forge: "gitlab" as const,
    repo: { owner: "g", repo: "r", url: "https://gitlab.com/g/r" },
    viewer: "me",
    defaultBranch: "main",
    canWrite: true,
    mergeMethods: ["merge" as const],
    deleteBranchOnMerge: false,
    truncated: false,
  };
  const pr = (n: number, head: string, updatedAt: string) => ({
    number: n,
    title: `t${n}`,
    url: "",
    author: "me",
    draft: false,
    updatedAt,
    head,
    base: "main",
    crossRepo: false,
    mergeable: "unknown" as const,
    mergeState: "unknown",
    checks: null,
    review: null,
  });

  it("splits open and stale, and files branches by their newest merged or closed PR", () => {
    const o = sortForgeOverview(
      base,
      [pr(1, "fresh", "2026-12-16T00:00:00Z"), pr(2, "sleepy", "2026-11-01T00:00:00Z")],
      [
        { name: "main", lastCommitAt: "2026-01-01T00:00:00Z", author: null },
        { name: "fresh", lastCommitAt: "2026-12-16T00:00:00Z", author: "me" },
        { name: "done", lastCommitAt: "2026-12-01T00:00:00Z", author: "me" },
        { name: "dropped", lastCommitAt: "2026-12-01T00:00:00Z", author: "me" },
        { name: "ancient", lastCommitAt: "2026-09-01T00:00:00Z", author: "you" },
        { name: "recent", lastCommitAt: "2026-12-10T00:00:00Z", author: "me" },
      ],
      [
        {
          number: 3,
          title: "",
          url: "",
          state: "closed",
          author: "me",
          at: "2026-12-02T00:00:00Z",
          head: "done",
          crossRepo: false,
        },
        {
          number: 4,
          title: "",
          url: "",
          state: "merged",
          author: "me",
          at: "2026-12-01T00:00:00Z",
          head: "done",
          crossRepo: false,
        },
        {
          number: 5,
          title: "",
          url: "",
          state: "closed",
          author: "me",
          at: "2026-12-03T00:00:00Z",
          head: "dropped",
          crossRepo: false,
        },
        {
          number: 6,
          title: "",
          url: "",
          state: "merged",
          author: "x",
          at: "2026-12-03T00:00:00Z",
          head: "recent",
          crossRepo: true,
        },
      ],
      NOW,
    );
    expect(o.open.map((p) => p.number)).toEqual([1]);
    expect(o.stale.map((p) => p.number)).toEqual([2]);
    expect(o.merged.map((b) => [b.name, b.pr?.number])).toEqual([["done", 4]]);
    expect(o.closed.map((b) => [b.name, b.pr?.number])).toEqual([["dropped", 5]]);
    // A fork's PR with the same branch name doesn't count; "recent" is too new to be old.
    expect(o.old.map((b) => b.name)).toEqual(["ancient"]);
  });
});

describe("GitLab", () => {
  type Call = { cmd: string; args: string[] };
  function fakeGlab(answer: (endpoint: string, args: string[]) => [number, unknown]) {
    const calls: Call[] = [];
    const run: Runner = async (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === "git" && args[0] === "remote")
        return { code: 0, stdout: "git@gitlab.com:acme/web/app.git\n", stderr: "" };
      if (cmd === "git") return { code: 0, stdout: "", stderr: "" };
      const endpoint = args.find((a) => a.startsWith("projects/") || a === "user") ?? "";
      const [code, body] = answer(endpoint, args);
      return { code, stdout: body === null ? "" : JSON.stringify(body), stderr: "" };
    };
    return { run, calls, deps: { run, glab: "/bin/glab" } };
  }

  const mr = (iid: number, state: string, branch: string, extra: object = {}) => ({
    iid,
    title: `MR ${iid}`,
    web_url: `https://gitlab.com/acme/web/app/-/merge_requests/${iid}`,
    state,
    updated_at: daysAgo(1),
    merged_at: state === "merged" ? daysAgo(2) : null,
    closed_at: state === "closed" ? daysAgo(2) : null,
    source_branch: branch,
    target_branch: "main",
    source_project_id: 7,
    target_project_id: 7,
    author: { username: "me" },
    detailed_merge_status: "mergeable",
    ...extra,
  });

  it("maps squash settings to merge methods", () => {
    expect(gitlabMergeMethods("never")).toEqual(["merge"]);
    expect(gitlabMergeMethods("always")).toEqual(["squash"]);
    expect(gitlabMergeMethods("default_on")).toEqual(["squash", "merge"]);
  });

  it("reads the project through glab api on the remote's host, nested groups included", async () => {
    const { deps, calls } = fakeGlab((e) => {
      if (e === "user") return [0, { username: "me", email: "me@acme.dev" }];
      if (e === "projects/acme%2Fweb%2Fapp")
        return [
          0,
          {
            id: 7,
            default_branch: "main",
            web_url: "https://gitlab.com/acme/web/app",
            squash_option: "default_off",
            permissions: { project_access: { access_level: 30 }, group_access: null },
          },
        ];
      if (e.includes("state=opened"))
        return [0, [mr(1, "opened", "feat", { has_conflicts: true })]];
      if (e.includes("state=merged")) return [0, [mr(2, "merged", "shipped")]];
      if (e.includes("state=closed")) return [0, []];
      if (e.includes("repository/branches"))
        return [
          0,
          [
            { name: "main", default: true, commit: { committed_date: daysAgo(1) } },
            { name: "feat", commit: { committed_date: daysAgo(1) } },
            {
              name: "shipped",
              commit: { committed_date: daysAgo(3), author_email: "ME@acme.dev" },
            },
            { name: "forgotten", commit: { committed_date: daysAgo(90), author_name: "Sam" } },
          ],
        ];
      return [1, { message: "unexpected" }];
    });
    const o = await gitlabOverview("/repo", deps);
    expect(o.forge).toBe("gitlab");
    expect(o.repo).toMatchObject({ owner: "acme/web", repo: "app" });
    expect(o.canWrite).toBe(true);
    expect(o.mergeMethods).toEqual(["merge", "squash"]);
    expect(o.open[0]).toMatchObject({ number: 1, mergeable: "conflicting", head: "feat" });
    expect(o.merged.map((b) => [b.name, b.author])).toEqual([["shipped", "me"]]);
    expect(o.old.map((b) => [b.name, b.author])).toEqual([["forgotten", "Sam"]]);
    const api = calls.find((c) => c.cmd === "/bin/glab");
    expect(api?.args.slice(0, 3)).toEqual(["api", "--hostname", "gitlab.com"]);
  });

  it("closes and merges, then deletes the source branch itself", async () => {
    const { deps, calls } = fakeGlab((e, args) => {
      if (e === "projects/acme%2Fweb%2Fapp") return [0, { id: 7, default_branch: "main" }];
      if (e.endsWith("/merge_requests/4")) return [0, mr(4, "opened", "fix/x")];
      if (args.includes("DELETE")) return [0, null];
      return [0, {}];
    });
    expect(await gitlabCloseMr("/repo", 4, true, deps)).toEqual({ number: 4, branchDeleted: true });
    const close = calls.find((c) => c.args.includes("state_event=close"));
    expect(close?.args).toContain("PUT");
    const del = calls.find((c) => c.args.includes("DELETE"));
    expect(del?.args.at(-1)).toBe("projects/acme%2Fweb%2Fapp/repository/branches/fix%2Fx");

    calls.length = 0;
    await gitlabMergeMr("/repo", 4, "squash", false, deps);
    const merge = calls.find((c) => c.args.some((a) => a.endsWith("/merge")));
    expect(merge?.args).toEqual(expect.arrayContaining(["-F", "squash=true"]));
    expect(calls.some((c) => c.args.includes("DELETE"))).toBe(false);
  });

  it("explains a missing remote or CLI", async () => {
    const run: Runner = async () => ({ code: 0, stdout: "git@github.com:a/b.git", stderr: "" });
    await expect(gitlabOverview("/repo", { run, glab: "/bin/glab" })).rejects.toThrow(
      /no GitLab remote/,
    );
    const { run: gl } = fakeGlab(() => [0, {}]);
    await expect(gitlabOverview("/repo", { run: gl, glab: null })).rejects.toThrow(/glab/);
  });
});

describe("Bitbucket", () => {
  const env = { BITBUCKET_USER: "me@acme.dev", BITBUCKET_API_TOKEN: "tok" };
  const originUrl = "git@bitbucket.org:acme/app.git";
  type Seen = { url: string; init: RequestInit };
  function fakeFetch(answer: (url: string, init: RequestInit) => [number, unknown]) {
    const seen: Seen[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      seen.push({ url, init: init ?? {} });
      const [status, body] = answer(url, init ?? {});
      return new Response(status === 204 || body === null ? null : JSON.stringify(body), {
        status,
      });
    }) as typeof fetch;
    return { f, seen };
  }
  const pr = (id: number, state: string, branch: string, extra: object = {}) => ({
    id,
    title: `PR ${id}`,
    state,
    updated_on: daysAgo(2),
    links: { html: { href: `https://bitbucket.org/acme/app/pull-requests/${id}` } },
    author: { nickname: "me" },
    source: { branch: { name: branch }, repository: { full_name: "acme/app" } },
    destination: {
      branch: {
        name: "main",
        merge_strategies: ["merge_commit", "squash", "fast_forward"],
        default_merge_strategy: "squash",
      },
      repository: { full_name: "acme/app" },
    },
    ...extra,
  });

  it("orders a branch's merge strategies default first", () => {
    expect(
      bitbucketMergeMethods({
        merge_strategies: ["merge_commit", "squash"],
        default_merge_strategy: "squash",
      }),
    ).toEqual(["squash", "merge"]);
    expect(bitbucketMergeMethods({})).toBeUndefined();
  });

  it("lists pull requests and branches with basic auth, following pages", async () => {
    const { f, seen } = fakeFetch((url) => {
      if (url.endsWith("/user")) return [200, { nickname: "me" }];
      if (url.includes("/user/permissions/")) return [200, { values: [{ permission: "write" }] }];
      if (url.includes("state=OPEN")) return [200, { values: [pr(1, "OPEN", "feat")] }];
      if (url.includes("state=MERGED"))
        return [
          200,
          { values: [pr(2, "DECLINED", "nope")], next: "https://api.bitbucket.org/2.0/page2" },
        ];
      if (url.endsWith("/page2")) return [200, { values: [pr(3, "MERGED", "shipped")] }];
      if (url.includes("/refs/branches"))
        return [
          200,
          {
            values: ["main", "feat", "nope", "shipped"].map((name) => ({
              name,
              target: { date: daysAgo(3), author: { user: { nickname: "me" } } },
            })),
          },
        ];
      if (url.endsWith("/repositories/acme/app"))
        return [
          200,
          {
            mainbranch: { name: "main" },
            links: { html: { href: "https://bitbucket.org/acme/app" } },
          },
        ];
      return [404, { error: { message: "nope" } }];
    });
    const o = await bitbucketOverview("/repo", { fetch: f, env, originUrl });
    expect(o.forge).toBe("bitbucket");
    expect(o.viewer).toBe("me");
    expect(o.canWrite).toBe(true);
    expect(o.open[0]).toMatchObject({
      number: 1,
      mergeMethods: ["squash", "merge", "fast_forward"],
    });
    expect(o.closed.map((b) => b.name)).toEqual(["nope"]);
    expect(o.merged.map((b) => b.name)).toEqual(["shipped"]);
    expect((seen[0]?.init.headers as Record<string, string> | undefined)?.Authorization).toBe(
      `Basic ${Buffer.from("me@acme.dev:tok").toString("base64")}`,
    );
  });

  it("merges with the chosen strategy and skips deleting while a merge is still running", async () => {
    let mergeStatus = 200;
    const { f, seen } = fakeFetch((url, init) => {
      if (url.endsWith("/merge"))
        return [mergeStatus, mergeStatus === 202 ? null : pr(5, "MERGED", "fix/x")];
      if (init.method === "DELETE") return [204, null];
      if (url.endsWith("/pullrequests/5")) return [200, pr(5, "OPEN", "fix/x")];
      return [200, { mainbranch: { name: "main" } }];
    });
    const deps = { fetch: f, env, originUrl };
    expect(await bitbucketMergePr("/repo", 5, "fast_forward", true, deps)).toEqual({
      number: 5,
      branchDeleted: true,
    });
    const merge = seen.find((s) => s.url.endsWith("/merge"));
    expect(JSON.parse(String(merge?.init.body))).toEqual({
      merge_strategy: "fast_forward",
      close_source_branch: false,
    });
    expect(seen.find((s) => s.init.method === "DELETE")?.url).toMatch(/refs\/branches\/fix%2Fx$/);

    mergeStatus = 202;
    seen.length = 0;
    expect(await bitbucketMergePr("/repo", 5, "merge", true, deps)).toEqual({
      number: 5,
      branchDeleted: false,
    });
    expect(seen.some((s) => s.init.method === "DELETE")).toBe(false);
  });

  it("refuses the main branch and reports Bitbucket's own errors", async () => {
    const { f } = fakeFetch((url, init) => {
      if (init.method === "DELETE") return [403, { error: { message: "Branch is restricted" } }];
      return [200, { mainbranch: { name: "main" } }];
    });
    const res = await bitbucketDeleteBranches("/repo", ["main", "old"], {
      fetch: f,
      env,
      originUrl,
    });
    expect(res.deleted).toEqual([]);
    expect(res.failed.map((x) => x.branch)).toEqual(["main", "old"]);
    expect(res.failed[1]?.error).toMatch(/Branch is restricted/);
  });

  it("asks for credentials first", async () => {
    await expect(bitbucketOverview("/repo", { env: {}, originUrl })).rejects.toThrow(
      /Settings → Integrations/,
    );
  });
});

describe("saving credentials", () => {
  const prev = process.env.RIG_DATA_DIR;
  const keys = [
    "LINEAR_API_KEY",
    "JIRA_BASE_URL",
    "JIRA_EMAIL",
    "JIRA_API_TOKEN",
    "BITBUCKET_USER",
    "BITBUCKET_API_TOKEN",
  ];
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    process.env.RIG_DATA_DIR = mkdtempSync(join(tmpdir(), "rig-trackers-"));
    for (const k of keys) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.RIG_DATA_DIR;
    else process.env.RIG_DATA_DIR = prev;
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("leaves other services alone when one is saved (fields passed as undefined)", () => {
    configureIssueTrackers({
      jiraBaseUrl: "https://acme.atlassian.net",
      jiraEmail: "me@acme.dev",
      jiraApiToken: "jira-token-123",
    });
    const s = configureIssueTrackers({
      linearApiKey: "lin_api_abcdefgh",
      jiraBaseUrl: undefined,
      jiraEmail: undefined,
      jiraApiToken: undefined,
      bitbucketUser: "me@acme.dev",
      bitbucketApiToken: "bb-token-123456",
    });
    expect(s.jira.configured).toBe(true);
    expect(s.linear.configured).toBe(true);
    expect(s.bitbucket.configured).toBe(true);
    expect(process.env.BITBUCKET_API_TOKEN).toBe("bb-token-123456");

    const cleared = configureIssueTrackers({ bitbucketUser: null, bitbucketApiToken: null });
    expect(cleared.bitbucket.configured).toBe(false);
    expect(getIssueTrackersStatus().jira.configured).toBe(true);
  });
});
