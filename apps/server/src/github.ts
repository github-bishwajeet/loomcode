import { execFile } from "node:child_process";
import type {
  CreatePrResult,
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
