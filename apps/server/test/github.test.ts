import { describe, expect, it } from "vitest";
import { parseGitHubRemote, toPullRequest } from "../src/github.js";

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
