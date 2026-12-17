/**
 * A folder kept as one branch of the private rig-cloud repo. Each upload replaces the branch with
 * a single new commit (no history of old snapshots), and git only sends files that changed.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git, gitOk, run } from "./gh.js";

const AUTHOR = {
  GIT_AUTHOR_NAME: "Rig",
  GIT_AUTHOR_EMAIL: "rig@users.noreply.github.com",
  GIT_COMMITTER_NAME: "Rig",
  GIT_COMMITTER_EMAIL: "rig@users.noreply.github.com",
};

const url = (repo: string) => `https://github.com/${repo}.git`;

async function ensureRepo(dir: string) {
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, ".git"))) await gitOk(null, ["init", "-q"], dir);
}

/** Uploads `dir` as `branch` of `repo`. False when nothing changed since the last upload. */
export async function pushFolder(
  token: string,
  repo: string,
  dir: string,
  branch: string,
  message: string,
  extraKey = "",
): Promise<boolean> {
  await ensureRepo(dir);
  await gitOk(null, ["-c", "core.autocrlf=false", "add", "-A", "--force", "."], dir);
  const tree = (await gitOk(null, ["write-tree"], dir)).trim();
  const marker = join(dir, ".git", "rig-pushed");
  const key = `${branch} ${tree} ${extraKey}`;
  if (existsSync(marker) && readFileSync(marker, "utf8") === key) return false;
  const r = await run("git", ["commit-tree", tree, "-m", message], { cwd: dir, env: AUTHOR });
  if (r.code !== 0) throw new Error(`git commit-tree failed: ${r.stderr.trim()}`);
  const commit = r.stdout.trim();
  await gitOk(
    token,
    ["push", "--force", "--quiet", url(repo), `${commit}:refs/heads/${branch}`],
    dir,
    300_000,
  );
  writeFileSync(marker, key);
  return true;
}

/**
 * Downloads `branch` of `repo` into `dir` (replacing what's there). The commit, or null when the
 * branch doesn't exist yet.
 */
export async function pullFolder(
  token: string,
  repo: string,
  branch: string,
  dir: string,
): Promise<string | null> {
  await ensureRepo(dir);
  const r = await git(
    token,
    ["fetch", "--quiet", "--depth", "1", "--force", url(repo), `refs/heads/${branch}`],
    dir,
    300_000,
  );
  if (r.code !== 0) {
    if (/couldn't find remote ref|not found/i.test(r.stderr)) return null;
    throw new Error(`Couldn't download ${branch}: ${r.stderr.trim().split("\n").pop()}`);
  }
  await gitOk(null, ["checkout", "-q", "-f", "--detach", "FETCH_HEAD"], dir);
  await gitOk(null, ["clean", "-fdxq"], dir);
  return (await gitOk(null, ["rev-parse", "HEAD"], dir)).trim();
}

/** Deletes a branch of `repo` (gone already is fine). */
export async function deleteRemoteBranch(token: string, repo: string, branch: string, cwd: string) {
  mkdirSync(cwd, { recursive: true });
  await git(token, ["push", "--quiet", url(repo), `:refs/heads/${branch}`], cwd, 60_000);
}
