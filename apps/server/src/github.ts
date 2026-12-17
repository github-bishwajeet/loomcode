import { execFile } from "node:child_process";
import type {
  CreatePrResult,
  GitHubBranchDeleteResult,
  GitHubBranchItem,
  GitHubMergeMethod,
  GitHubOverview,
  GitHubPrActionResult,
  GitHubPrItem,
  GitHubRepo,
  GitHubStatus,
  GitPushResult,
  PullRequest,
} from "@rigcode/contracts";
import { findBinary } from "./agents/detect.js";
import { GitError } from "./git.js";

type Out = { code: number; stdout: string; stderr: string };

function exec(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<Out> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        // Never wait for a password prompt nobody can see.
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", NO_COLOR: "1" },
      },
      (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { killed?: boolean }) | null;
        if (e?.code === "ENOENT") return reject(new GitError(`${cmd} isn't installed`));
        if (e?.killed)
          return reject(new GitError(`${cmd} ${args[0]} took too long and was stopped`));
        resolve({
          code: e ? (typeof e.code === "number" ? e.code : 1) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
        });
      },
    );
  });
}

/** owner/repo from an origin URL: https, ssh (git@github.com:o/r.git) or ssh:// forms. Exported for tests. */
export function parseGitHubRemote(url: string): GitHubRepo | null {
  const m =
    /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(
      url.trim(),
    );
  if (!m?.[1] || !m[2]) return null;
  return { owner: m[1], repo: m[2], url: `https://github.com/${m[1]}/${m[2]}` };
}

async function origin(cwd: string): Promise<GitHubRepo | null> {
  const r = await exec("git", ["remote", "get-url", "origin"], cwd, 5000);
  return r.code === 0 ? parseGitHubRemote(r.stdout) : null;
}

async function currentBranch(cwd: string): Promise<string | null> {
  const r = await exec("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], cwd, 5000);
  return r.code === 0 ? r.stdout.trim() || null : null;
}

/** origin's default branch, from the remote HEAD Git recorded at clone time. */
async function defaultBranch(cwd: string): Promise<string | null> {
  const r = await exec(
    "git",
    ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"],
    cwd,
    5000,
  );
  return r.code === 0 ? r.stdout.trim().replace(/^origin\//, "") || null : null;
}

const ghPath = () => findBinary(["gh"]);
let ghAuth: { at: number; ok: boolean } | null = null;

async function ghState(cwd: string): Promise<GitHubStatus["gh"]> {
  const gh = ghPath();
  if (!gh) return "missing";
  if (!ghAuth || Date.now() - ghAuth.at > 60_000) {
    const r = await exec(gh, ["auth", "status", "--hostname", "github.com"], cwd, 10_000);
    ghAuth = { at: Date.now(), ok: r.code === 0 };
  }
  return ghAuth.ok ? "ready" : "signed-out";
}

type GhPr = {
  number: number;
  url: string;
  title: string;
  state: string;
  isDraft: boolean;
  baseRefName: string;
  reviewDecision: string | null;
  statusCheckRollup?: { status?: string; conclusion?: string; state?: string }[];
};

/** Exported for tests. */
export function toPullRequest(p: GhPr): PullRequest {
  const checks = { passed: 0, failed: 0, pending: 0 };
  for (const c of p.statusCheckRollup ?? []) {
    // Check runs have status/conclusion; commit statuses have state.
    const outcome = (c.conclusion || c.state || "").toUpperCase();
    if (c.status && c.status.toUpperCase() !== "COMPLETED") checks.pending++;
    else if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(outcome)) checks.passed++;
    else if (outcome === "PENDING" || outcome === "EXPECTED" || !outcome) checks.pending++;
    else checks.failed++;
  }
  const review = (p.reviewDecision ?? "").toLowerCase();
  return {
    number: p.number,
    url: p.url,
    title: p.title,
    state: p.state === "MERGED" ? "merged" : p.state === "CLOSED" ? "closed" : "open",
    draft: p.isDraft,
    base: p.baseRefName,
    checks,
    review:
      review === "approved" || review === "changes_requested" || review === "review_required"
        ? review
        : null,
  };
}

const PR_FIELDS = "number,url,title,state,isDraft,baseRefName,reviewDecision,statusCheckRollup";

async function prFor(cwd: string, branch: string): Promise<PullRequest | null> {
  const gh = ghPath();
  if (!gh) return null;
  const r = await exec(gh, ["pr", "view", branch, "--json", PR_FIELDS], cwd, 15_000);
  if (r.code !== 0) return null; // no PR for this branch
  try {
    return toPullRequest(JSON.parse(r.stdout) as GhPr);
  } catch {
    return null;
  }
}

export async function githubStatus(cwd: string): Promise<GitHubStatus> {
  const [repo, branch] = await Promise.all([origin(cwd), currentBranch(cwd)]);
  if (!repo) return { repo: null, gh: "missing", branch, defaultBranch: null, pr: null };
  const [gh, base] = await Promise.all([ghState(cwd), defaultBranch(cwd)]);
  const pr = gh === "ready" && branch ? await prFor(cwd, branch) : null;
  return { repo, gh, branch, defaultBranch: base, pr };
}

function pushError(stderr: string): string {
  if (/could not read Username|Authentication failed|terminal prompts disabled/i.test(stderr))
    return "GitHub asked for a password. Sign in once with: gh auth login (or set up an SSH key), then push again.";
  if (/Permission denied \(publickey\)/i.test(stderr))
    return "GitHub didn't accept your SSH key. Check it with: ssh -T git@github.com";
  if (/\[rejected\].*(fetch first|non-fast-forward)/i.test(stderr))
    return "GitHub has commits this branch doesn't. Pull or update the branch first, then push.";
  return stderr.trim().split("\n").slice(-3).join("\n") || "git push failed";
}

export async function push(cwd: string): Promise<GitPushResult> {
  const branch = await currentBranch(cwd);
  if (!branch) throw new GitError("Check out a branch before pushing (HEAD is detached).");
  if (!(await origin(cwd)))
    throw new GitError("This repository has no GitHub remote named origin.");
  const r = await exec(
    "git",
    ["push", "--set-upstream", "origin", `HEAD:refs/heads/${branch}`],
    cwd,
    120_000,
  );
  if (r.code !== 0) throw new GitError(pushError(r.stderr));
  return { branch, remote: "origin" };
}

export async function createPr(
  cwd: string,
  opts: { title: string; body: string; base: string; draft: boolean },
): Promise<CreatePrResult> {
  const repo = await origin(cwd);
  if (!repo) throw new GitError("This repository has no GitHub remote named origin.");
  const { branch } = await push(cwd);
  if (branch === opts.base)
    throw new GitError(
      `You're on ${branch}, the base branch. Use a separate branch for a pull request.`,
    );
  const gh = ghPath();
  const compare = `${repo.url}/compare/${encodeURIComponent(opts.base)}...${encodeURIComponent(branch)}?expand=1&title=${encodeURIComponent(opts.title)}&body=${encodeURIComponent(opts.body)}`;
  if (!gh || (await ghState(cwd)) !== "ready") return { url: compare, created: false };
  const args = [
    "pr",
    "create",
    "--head",
    branch,
    "--base",
    opts.base,
    "--title",
    opts.title,
    "--body",
    opts.body,
  ];
  if (opts.draft) args.push("--draft");
  const r = await exec(gh, args, cwd, 60_000);
  if (r.code !== 0) {
    const existing = /already exists[^\n]*\n?(https:\/\/\S+)/i.exec(r.stderr + r.stdout)?.[1];
    if (existing) return { url: existing, created: false };
    throw new GitError(r.stderr.trim().split("\n").slice(-3).join("\n") || "gh pr create failed");
  }
  const url = /https:\/\/github\.com\/\S+\/pull\/\d+/.exec(r.stdout)?.[0] ?? r.stdout.trim();
  return { url, created: true };
}

// ---------- Housekeeping: open PRs and leftover branches ----------

const PRS_QUERY = `query($owner:String!,$name:String!){
  viewer{login}
  repository(owner:$owner,name:$name){
    defaultBranchRef{name}
    viewerPermission
    deleteBranchOnMerge
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
    pullRequests(states:OPEN,first:100,orderBy:{field:UPDATED_AT,direction:DESC}){
      totalCount
      nodes{number title url isDraft updatedAt headRefName baseRefName author{login}
        isCrossRepository mergeable mergeStateStatus reviewDecision
        commits(last:1){nodes{commit{statusCheckRollup{state}}}}}
    }
  }
}`;

const REFS_QUERY = `query($owner:String!,$name:String!,$after:String){
  repository(owner:$owner,name:$name){
    refs(refPrefix:"refs/heads/",first:100,after:$after){
      totalCount
      pageInfo{hasNextPage endCursor}
      nodes{name target{... on Commit{committedDate author{user{login}}}}
        associatedPullRequests(first:5,orderBy:{field:UPDATED_AT,direction:DESC}){
          nodes{number title url state updatedAt closedAt mergedAt headRefName author{login}}}}
    }
  }
}`;

/** Branch pages to read (100 each). GitHub can't sort branches by date, so read them all. */
const MAX_REF_PAGES = 5;

type Login = { login: string } | null;
/** The GraphQL answer, as far as Rig reads it. Exported for tests. */
export type OverviewRaw = {
  viewer: { login: string };
  repository: {
    defaultBranchRef: { name: string } | null;
    viewerPermission: string | null;
    deleteBranchOnMerge: boolean;
    mergeCommitAllowed: boolean;
    squashMergeAllowed: boolean;
    rebaseMergeAllowed: boolean;
    pullRequests: {
      totalCount: number;
      nodes: {
        number: number;
        title: string;
        url: string;
        isDraft: boolean;
        updatedAt: string;
        headRefName: string;
        baseRefName: string;
        author: Login;
        isCrossRepository: boolean;
        mergeable: string;
        mergeStateStatus: string;
        reviewDecision: string | null;
        commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] };
      }[];
    };
    refs: {
      totalCount: number;
      nodes: {
        name: string;
        target: { committedDate?: string; author?: { user: Login } | null } | null;
        associatedPullRequests: {
          nodes: {
            number: number;
            title: string;
            url: string;
            state: string;
            updatedAt: string;
            closedAt: string | null;
            mergedAt: string | null;
            headRefName: string;
            author: Login;
          }[];
        };
      }[];
    };
  };
};

const DAY = 86_400_000;

/** Sorts the GraphQL answer into the modal's lists. Exported for tests. */
export function classifyOverview(
  repo: GitHubRepo,
  raw: OverviewRaw,
  now = Date.now(),
  staleDays = 14,
  oldBranchDays = 30,
): GitHubOverview {
  const r = raw.repository;
  const defaultBranch = r.defaultBranchRef?.name ?? null;
  const open: GitHubPrItem[] = [];
  const stale: GitHubPrItem[] = [];
  for (const p of r.pullRequests.nodes) {
    const rollup = p.commits.nodes[0]?.commit.statusCheckRollup?.state?.toUpperCase();
    const review = (p.reviewDecision ?? "").toLowerCase();
    const item: GitHubPrItem = {
      number: p.number,
      title: p.title,
      url: p.url,
      author: p.author?.login ?? null,
      draft: p.isDraft,
      updatedAt: p.updatedAt,
      head: p.headRefName,
      base: p.baseRefName,
      crossRepo: p.isCrossRepository,
      mergeable:
        p.mergeable === "MERGEABLE"
          ? "mergeable"
          : p.mergeable === "CONFLICTING"
            ? "conflicting"
            : "unknown",
      mergeState: (p.mergeStateStatus || "unknown").toLowerCase(),
      checks: !rollup
        ? null
        : rollup === "SUCCESS"
          ? "success"
          : rollup === "FAILURE" || rollup === "ERROR"
            ? "failure"
            : "pending",
      review:
        review === "approved" || review === "changes_requested" || review === "review_required"
          ? review
          : null,
    };
    (now - Date.parse(p.updatedAt) > staleDays * DAY ? stale : open).push(item);
  }

  const merged: GitHubBranchItem[] = [];
  const closed: GitHubBranchItem[] = [];
  const old: GitHubBranchItem[] = [];
  for (const ref of r.refs.nodes) {
    if (ref.name === defaultBranch) continue;
    // A branch can be the base of other PRs too; only PRs it is the head of count.
    const prs = ref.associatedPullRequests.nodes.filter((p) => p.headRefName === ref.name);
    if (prs.some((p) => p.state === "OPEN")) continue; // listed with the open PRs
    const lastCommitAt = ref.target?.committedDate ?? null;
    const base = { name: ref.name, lastCommitAt, author: ref.target?.author?.user?.login ?? null };
    const pr = prs.find((p) => p.state === "MERGED") ?? prs[0];
    if (pr) {
      const state = pr.state === "MERGED" ? "merged" : "closed";
      (state === "merged" ? merged : closed).push({
        ...base,
        pr: {
          number: pr.number,
          title: pr.title,
          url: pr.url,
          state,
          author: pr.author?.login ?? null,
          at: pr.mergedAt ?? pr.closedAt ?? pr.updatedAt,
        },
      });
    } else if (lastCommitAt && now - Date.parse(lastCommitAt) > oldBranchDays * DAY) {
      old.push({ ...base, pr: null });
    }
  }

  const newest = (a: string | null | undefined, b: string | null | undefined) =>
    (b ? Date.parse(b) : 0) - (a ? Date.parse(a) : 0);
  merged.sort((a, b) => newest(a.pr?.at, b.pr?.at));
  closed.sort((a, b) => newest(a.pr?.at, b.pr?.at));
  old.sort((a, b) => newest(a.lastCommitAt, b.lastCommitAt));

  const perm = (r.viewerPermission ?? "").toUpperCase();
  const mergeMethods: GitHubMergeMethod[] = [];
  if (r.squashMergeAllowed) mergeMethods.push("squash");
  if (r.mergeCommitAllowed) mergeMethods.push("merge");
  if (r.rebaseMergeAllowed) mergeMethods.push("rebase");
  return {
    forge: "github",
    repo,
    viewer: raw.viewer.login,
    defaultBranch,
    canWrite: ["WRITE", "MAINTAIN", "ADMIN"].includes(perm),
    mergeMethods,
    deleteBranchOnMerge: r.deleteBranchOnMerge,
    staleDays,
    oldBranchDays,
    open,
    stale,
    merged,
    closed,
    old,
    truncated: r.refs.totalCount > r.refs.nodes.length || r.pullRequests.totalCount > 100,
  };
}

function ghError(r: Out, fallback: string): string {
  const text = (r.stderr || r.stdout).trim();
  const msg = /"message":\s*"([^"]+)"/.exec(text)?.[1];
  return msg || text.split("\n").slice(-2).join("\n") || fallback;
}

/** The repo and a ready gh binary, or a clear reason why not. */
async function ghRepo(cwd: string): Promise<{ gh: string; repo: GitHubRepo }> {
  const repo = await origin(cwd);
  if (!repo) throw new GitError("This repository has no GitHub remote named origin.");
  const gh = ghPath();
  if (!gh) throw new GitError("Install the GitHub CLI (gh) to manage pull requests from Rig.");
  if ((await ghState(cwd)) !== "ready")
    throw new GitError("Sign in to GitHub once with: gh auth login");
  return { gh, repo };
}

async function graphql<T>(gh: string, cwd: string, query: string, vars: Record<string, string>) {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [k, v] of Object.entries(vars)) args.push("-F", `${k}=${v}`);
  const r = await exec(gh, args, cwd, 45_000);
  if (r.code !== 0) throw new GitError(ghError(r, "Couldn't load pull requests from GitHub"));
  const body = JSON.parse(r.stdout) as { data?: T; errors?: { message: string }[] };
  if (!body.data) throw new GitError(body.errors?.[0]?.message ?? "GitHub didn't answer");
  return body.data;
}

type RefsPage = {
  repository: {
    refs: OverviewRaw["repository"]["refs"] & {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  } | null;
};

export async function githubOverview(cwd: string): Promise<GitHubOverview> {
  const { gh, repo } = await ghRepo(cwd);
  const vars = { owner: repo.owner, name: repo.repo };
  const refsAll = async () => {
    const nodes: OverviewRaw["repository"]["refs"]["nodes"] = [];
    let totalCount = 0;
    let after: string | null = null;
    for (let page = 0; page < MAX_REF_PAGES; page++) {
      const data: RefsPage = await graphql<RefsPage>(
        gh,
        cwd,
        REFS_QUERY,
        after ? { ...vars, after } : vars,
      );
      const refs = data.repository?.refs;
      if (!refs) break;
      totalCount = refs.totalCount;
      nodes.push(...refs.nodes);
      if (!refs.pageInfo.hasNextPage || !refs.pageInfo.endCursor) break;
      after = refs.pageInfo.endCursor;
    }
    return { totalCount, nodes };
  };
  const [prs, refs] = await Promise.all([
    graphql<{
      viewer: OverviewRaw["viewer"];
      repository: Omit<OverviewRaw["repository"], "refs"> | null;
    }>(gh, cwd, PRS_QUERY, vars),
    refsAll(),
  ]);
  if (!prs.repository) throw new GitError("GitHub didn't return this repository");
  return classifyOverview(repo, {
    viewer: prs.viewer,
    repository: { ...prs.repository, refs },
  });
}

async function deleteRemoteBranch(
  gh: string,
  repo: GitHubRepo,
  cwd: string,
  branch: string,
): Promise<string | null> {
  const ref = branch.split("/").map(encodeURIComponent).join("/");
  const r = await exec(
    gh,
    ["api", "-X", "DELETE", `repos/${repo.owner}/${repo.repo}/git/refs/heads/${ref}`],
    cwd,
    20_000,
  );
  // Already gone (GitHub may delete merged branches by itself) counts as done.
  if (r.code !== 0 && !/Reference does not exist|Not Found/i.test(r.stderr + r.stdout))
    return ghError(r, "GitHub refused to delete the branch");
  // Drop the stale origin/<branch> ref too; the local branch, if any, is left alone.
  await exec("git", ["branch", "-dr", `origin/${branch}`], cwd, 5000).catch(() => {});
  return null;
}

async function defaultBranchOf(gh: string, repo: GitHubRepo, cwd: string) {
  const r = await exec(
    gh,
    ["api", `repos/${repo.owner}/${repo.repo}`, "--jq", ".default_branch"],
    cwd,
    15_000,
  );
  return r.code === 0 ? r.stdout.trim() || null : await defaultBranch(cwd);
}

export async function deleteBranches(
  cwd: string,
  branches: string[],
): Promise<GitHubBranchDeleteResult> {
  const { gh, repo } = await ghRepo(cwd);
  const main = await defaultBranchOf(gh, repo, cwd);
  const result: GitHubBranchDeleteResult = { deleted: [], failed: [] };
  for (const branch of [...new Set(branches)]) {
    if (branch === main) {
      result.failed.push({ branch, error: "The default branch can't be deleted" });
      continue;
    }
    const error = await deleteRemoteBranch(gh, repo, cwd, branch);
    if (error) result.failed.push({ branch, error });
    else result.deleted.push(branch);
  }
  return result;
}

type PrHead = { headRefName: string; isCrossRepository: boolean; state: string };

async function prHead(gh: string, repo: GitHubRepo, cwd: string, n: number): Promise<PrHead> {
  const r = await exec(
    gh,
    [
      "pr",
      "view",
      String(n),
      "--repo",
      `${repo.owner}/${repo.repo}`,
      "--json",
      "headRefName,isCrossRepository,state",
    ],
    cwd,
    15_000,
  );
  if (r.code !== 0) throw new GitError(ghError(r, `Couldn't find pull request #${n}`));
  return JSON.parse(r.stdout) as PrHead;
}

async function afterPr(
  gh: string,
  repo: GitHubRepo,
  cwd: string,
  head: PrHead,
  n: number,
  deleteBranch: boolean,
): Promise<GitHubPrActionResult> {
  if (!deleteBranch || head.isCrossRepository) return { number: n, branchDeleted: false };
  const main = await defaultBranchOf(gh, repo, cwd);
  if (head.headRefName === main) return { number: n, branchDeleted: false };
  const error = await deleteRemoteBranch(gh, repo, cwd, head.headRefName);
  if (error) throw new GitError(`#${n} is done, but its branch wasn't deleted: ${error}`);
  return { number: n, branchDeleted: true };
}

export async function closePr(
  cwd: string,
  n: number,
  deleteBranch: boolean,
): Promise<GitHubPrActionResult> {
  const { gh, repo } = await ghRepo(cwd);
  const head = await prHead(gh, repo, cwd, n);
  if (head.state === "OPEN") {
    const r = await exec(
      gh,
      ["pr", "close", String(n), "--repo", `${repo.owner}/${repo.repo}`],
      cwd,
      30_000,
    );
    if (r.code !== 0) throw new GitError(ghError(r, `Couldn't close #${n}`));
  }
  return afterPr(gh, repo, cwd, head, n, deleteBranch);
}

export async function mergePr(
  cwd: string,
  n: number,
  method: GitHubMergeMethod,
  deleteBranch: boolean,
): Promise<GitHubPrActionResult> {
  const { gh, repo } = await ghRepo(cwd);
  const head = await prHead(gh, repo, cwd, n);
  if (head.state !== "MERGED") {
    // --repo keeps gh away from the local checkout; the branch is deleted below via the API.
    const r = await exec(
      gh,
      ["pr", "merge", String(n), "--repo", `${repo.owner}/${repo.repo}`, `--${method}`],
      cwd,
      60_000,
    );
    if (r.code !== 0) throw new GitError(ghError(r, `Couldn't merge #${n}`));
  }
  return afterPr(gh, repo, cwd, head, n, deleteBranch);
}
