/**
 * Pull requests that ask you for a review, across every GitHub account signed in to gh. Only
 * direct requests count (not ones sent to a team you're in), so the list is people asking you.
 */

import { join } from "node:path";
import type { ReviewRequest, ReviewRequestsResult } from "@rigcode/contracts";
import { dataDir } from "./config.js";
import { ghAs, listGitHubAccounts } from "./github-accounts.js";

type SearchItem = {
  number?: number;
  title?: string;
  html_url?: string;
  repository_url?: string;
  updated_at?: string;
  draft?: boolean;
  user?: { login?: string } | null;
};

const QUERY = "is:pr is:open archived:false user-review-requested:@me";

/** owner/repo from an API repository URL. */
function repoOf(url: string | undefined): string | null {
  const m = /\/repos\/([^/]+)\/([^/]+)$/.exec(url ?? "");
  return m ? `${m[1]}/${m[2]}` : null;
}

/** Turns one account's search results into review requests. Exported for tests. */
export function parseReviewSearch(
  account: string,
  stdout: string,
  projectFor: (repo: string) => string | null,
): ReviewRequest[] {
  const items = (JSON.parse(stdout) as { items?: SearchItem[] }).items ?? [];
  const out: ReviewRequest[] = [];
  for (const i of items) {
    const repo = repoOf(i.repository_url);
    if (!repo || !i.number || !i.html_url) continue;
    out.push({
      id: `${account}:${repo}#${i.number}`,
      account,
      repo,
      number: i.number,
      title: i.title ?? `#${i.number}`,
      url: i.html_url,
      author: i.user?.login ?? null,
      draft: Boolean(i.draft),
      updatedAt: Date.parse(i.updated_at ?? "") || 0,
      projectId: projectFor(repo),
    });
  }
  return out;
}

let cache: { at: number; result: ReviewRequestsResult } | null = null;

export async function reviewRequests(
  projectFor: (repo: string) => string | null,
): Promise<ReviewRequestsResult> {
  // Several windows poll this; one GitHub search a minute is plenty.
  if (cache && Date.now() - cache.at < 60_000) return cache.result;
  const accounts = (await listGitHubAccounts()).filter((a) => a.ok).map((a) => a.login);
  const errors: string[] = [];
  const lists = await Promise.all(
    accounts.map(async (login) => {
      const r = await ghAs(login, [
        "api",
        "-X",
        "GET",
        "search/issues",
        "-f",
        `q=${QUERY}`,
        "-f",
        "per_page=50",
        "-f",
        "sort=updated",
      ]);
      if (r.code !== 0) {
        errors.push(`${login}: ${(r.stderr || r.stdout).trim().split("\n")[0] ?? "failed"}`);
        return [];
      }
      try {
        return parseReviewSearch(login, r.stdout, projectFor);
      } catch {
        errors.push(`${login}: GitHub sent something Rig couldn't read`);
        return [];
      }
    }),
  );
  const requests = lists.flat().sort((a, b) => b.updatedAt - a.updatedAt);
  const result = { accounts, requests, errors, reviewsDir: join(dataDir(), "pr-reviews") };
  cache = { at: Date.now(), result };
  return result;
}
