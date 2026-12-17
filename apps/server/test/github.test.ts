import { describe, expect, it } from "vitest";
import {
  classifyOverview,
  type OverviewRaw,
  parseGitHubRemote,
  toPullRequest,
} from "../src/github.js";

describe("GitHub remotes", () => {
  it("reads https, ssh and ssh:// URLs", () => {
    const want = { owner: "acme", repo: "app", url: "https://github.com/acme/app" };
    expect(parseGitHubRemote("https://github.com/acme/app.git")).toEqual(want);
    expect(parseGitHubRemote("https://token@github.com/acme/app")).toEqual(want);
    expect(parseGitHubRemote("git@github.com:acme/app.git\n")).toEqual(want);
    expect(parseGitHubRemote("ssh://git@github.com/acme/app.git")).toEqual(want);
    expect(parseGitHubRemote("https://gitlab.com/acme/app.git")).toBeNull();
  });
});

describe("pull request summary", () => {
  it("counts checks by outcome", () => {
    const pr = toPullRequest({
      number: 7,
      url: "https://github.com/acme/app/pull/7",
      title: "Fix",
      state: "OPEN",
      isDraft: false,
      baseRefName: "main",
      reviewDecision: "APPROVED",
      statusCheckRollup: [
        { status: "COMPLETED", conclusion: "SUCCESS" },
        { status: "COMPLETED", conclusion: "FAILURE" },
        { status: "IN_PROGRESS", conclusion: "" },
        { state: "SUCCESS" },
        { state: "PENDING" },
      ],
    });
    expect(pr.checks).toEqual({ passed: 2, failed: 1, pending: 2 });
    expect(pr.state).toBe("open");
    expect(pr.review).toBe("approved");
  });
});

describe("GitHub housekeeping overview", () => {
  const now = Date.parse("2026-12-17T00:00:00Z");
  const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();
  const repo = { owner: "acme", repo: "app", url: "https://github.com/acme/app" };
  const pr = (number: number, updated: number, extra: Record<string, unknown> = {}) => ({
    number,
    title: `PR ${number}`,
    url: `https://github.com/acme/app/pull/${number}`,
    isDraft: false,
    updatedAt: daysAgo(updated),
    headRefName: `feat-${number}`,
    baseRefName: "main",
    author: { login: "me" },
    isCrossRepository: false,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
    ...extra,
  });
  const ref = (name: string, committed: number, prs: Record<string, unknown>[] = []) => ({
    name,
    target: { committedDate: daysAgo(committed), author: { user: { login: "me" } } },
    associatedPullRequests: {
      nodes: prs.map((p) => ({
        title: "t",
        url: "u",
        updatedAt: daysAgo(committed),
        closedAt: null,
        mergedAt: null,
        headRefName: name,
        author: { login: "me" },
        ...p,
      })),
    },
  });
  const raw = (pulls: unknown[], refs: unknown[]) =>
    ({
      viewer: { login: "me" },
      repository: {
        defaultBranchRef: { name: "main" },
        viewerPermission: "WRITE",
        deleteBranchOnMerge: false,
        mergeCommitAllowed: true,
        squashMergeAllowed: true,
        rebaseMergeAllowed: false,
        pullRequests: { totalCount: pulls.length, nodes: pulls },
        refs: { totalCount: refs.length, nodes: refs },
      },
    }) as OverviewRaw;

  it("splits open pull requests into recent and stale", () => {
    const o = classifyOverview(
      repo,
      raw([pr(1, 2), pr(2, 20, { mergeable: "CONFLICTING", reviewDecision: null })], []),
      now,
    );
    expect(o.open.map((p) => p.number)).toEqual([1]);
    expect(o.stale.map((p) => p.number)).toEqual([2]);
    expect(o.open[0]).toMatchObject({
      mergeable: "mergeable",
      checks: "success",
      review: "approved",
    });
    expect(o.stale[0]).toMatchObject({ mergeable: "conflicting", review: null });
    expect(o.canWrite).toBe(true);
    expect(o.mergeMethods).toEqual(["squash", "merge"]);
  });

  it("sorts leftover branches by what happened to their pull request", () => {
    const o = classifyOverview(
      repo,
      raw(
        [],
        [
          ref("main", 400),
          ref("done", 3, [{ number: 5, state: "MERGED", mergedAt: daysAgo(2) }]),
          ref("dropped", 3, [{ number: 6, state: "CLOSED", closedAt: daysAgo(1) }]),
          ref("busy", 90, [{ number: 7, state: "OPEN" }]),
          // Only the base of another PR, never a head: counts as having no PR.
          ref("ancient", 60, [{ number: 8, state: "MERGED", headRefName: "other" }]),
          ref("fresh", 5),
          // Closed once, then reopened as a new PR and merged: merged wins.
          ref("retry", 3, [
            { number: 9, state: "CLOSED" },
            { number: 10, state: "MERGED" },
          ]),
        ],
      ),
      now,
    );
    expect(o.merged.map((b) => [b.name, b.pr?.number])).toEqual([
      ["done", 5],
      ["retry", 10],
    ]);
    expect(o.closed.map((b) => b.name)).toEqual(["dropped"]);
    expect(o.old.map((b) => b.name)).toEqual(["ancient"]);
    expect(o.truncated).toBe(false);
  });
});
