import { describe, expect, it } from "vitest";
import { parseReviewSearch } from "../src/review-requests.js";

describe("parseReviewSearch", () => {
  it("turns GitHub search results into review requests matched to projects", () => {
    const stdout = JSON.stringify({
      items: [
        {
          number: 12,
          title: "Add login",
          html_url: "https://github.com/acme/web/pull/12",
          repository_url: "https://api.github.com/repos/acme/web",
          updated_at: "2026-12-18T10:00:00Z",
          draft: false,
          user: { login: "sam" },
        },
        { number: 3, html_url: "https://github.com/x/y/pull/3", repository_url: "bad" },
      ],
    });
    const out = parseReviewSearch("me", stdout, (repo) => (repo === "acme/web" ? "p1" : null));
    expect(out).toEqual([
      {
        id: "me:acme/web#12",
        account: "me",
        repo: "acme/web",
        number: 12,
        title: "Add login",
        url: "https://github.com/acme/web/pull/12",
        author: "sam",
        draft: false,
        updatedAt: Date.parse("2026-12-18T10:00:00Z"),
        projectId: "p1",
      },
    ]);
  });
});
