/**
 * Shared sorting for the pull request window on GitLab and Bitbucket (GitHub has its own,
 * driven by one GraphQL answer). Each host reads its API into these plain rows; this turns
 * them into the same open / stale / merged / closed / old lists.
 */
import type { GitHubBranchItem, GitHubOverview, GitHubPrItem } from "@rigcode/contracts";

const DAY = 86_400_000;

export type ForgeBranchRow = {
  name: string;
  lastCommitAt: string | null;
  /** Login of the last commit's author, when the host can tell. */
  author: string | null;
};

/** A merged or closed (declined) pull request, to explain why a branch is still around. */
export type ForgeDonePr = {
  number: number;
  title: string;
  url: string;
  state: "merged" | "closed";
  author: string | null;
  at: string | null;
  head: string;
  /** Head branch lives in a fork. */
  crossRepo: boolean;
};

export type ForgeOverviewBase = Omit<
  GitHubOverview,
  "open" | "stale" | "merged" | "closed" | "old" | "staleDays" | "oldBranchDays"
>;

export function sortForgeOverview(
  base: ForgeOverviewBase,
  openPrs: GitHubPrItem[],
  branches: ForgeBranchRow[],
  donePrs: ForgeDonePr[],
  now = Date.now(),
  staleDays = 14,
  oldBranchDays = 30,
): GitHubOverview {
  const open: GitHubPrItem[] = [];
  const stale: GitHubPrItem[] = [];
  for (const p of openPrs) (now - Date.parse(p.updatedAt) > staleDays * DAY ? stale : open).push(p);

  const openHeads = new Set(openPrs.filter((p) => !p.crossRepo).map((p) => p.head));
  const newest = (a: string | null | undefined, b: string | null | undefined) =>
    (b ? Date.parse(b) : 0) - (a ? Date.parse(a) : 0);
  const done = [...donePrs].filter((p) => !p.crossRepo).sort((a, b) => newest(a.at, b.at));

  const merged: GitHubBranchItem[] = [];
  const closed: GitHubBranchItem[] = [];
  const old: GitHubBranchItem[] = [];
  for (const b of branches) {
    if (b.name === base.defaultBranch || openHeads.has(b.name)) continue;
    const prs = done.filter((p) => p.head === b.name);
    const pr = prs.find((p) => p.state === "merged") ?? prs[0];
    if (pr) {
      (pr.state === "merged" ? merged : closed).push({
        ...b,
        pr: {
          number: pr.number,
          title: pr.title,
          url: pr.url,
          state: pr.state,
          author: pr.author,
          at: pr.at,
        },
      });
    } else if (b.lastCommitAt && now - Date.parse(b.lastCommitAt) > oldBranchDays * DAY) {
      old.push({ ...b, pr: null });
    }
  }

  const byUpdate = (a: GitHubPrItem, b: GitHubPrItem) => newest(a.updatedAt, b.updatedAt);
  open.sort(byUpdate);
  stale.sort(byUpdate);
  merged.sort((a, b) => newest(a.pr?.at, b.pr?.at));
  closed.sort((a, b) => newest(a.pr?.at, b.pr?.at));
  old.sort((a, b) => newest(a.lastCommitAt, b.lastCommitAt));
  return { ...base, staleDays, oldBranchDays, open, stale, merged, closed, old };
}

/** Pull out the readable part of an API error body. */
export function apiMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  const m = o.message ?? o.error_description ?? o.error;
  if (typeof m === "string") return m;
  if (m && typeof m === "object") {
    const inner = (m as Record<string, unknown>).message;
    if (typeof inner === "string") return inner;
    // GitLab: { message: { base: ["…"] } }
    const first = Object.values(m as Record<string, unknown>).flat()[0];
    if (typeof first === "string") return first;
  }
  return null;
}
