/**
 * Several GitHub accounts signed in to gh on one computer. Rig runs gh as the account chosen for
 * each repo (GH_TOKEN for that one call), so the active account in the user's terminal never
 * changes. With no choice saved, the repo owner's own account wins, then gh's active account.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GitHubAccount } from "@rigcode/contracts";
import { findBinary } from "./agents/detect.js";
import { dataDir } from "./config.js";

type Out = { code: number; stdout: string; stderr: string };
export type GhRun = (args: string[], env?: Record<string, string>) => Promise<Out>;

const defaultRun: GhRun = (args, env) =>
  new Promise((resolve) => {
    const gh = findBinary(["gh"]);
    if (!gh) return resolve({ code: 127, stdout: "", stderr: "gh isn't installed" });
    execFile(
      gh,
      args,
      {
        timeout: 10_000,
        env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1", ...env },
      },
      (err, stdout, stderr) =>
        resolve({
          code: !err ? 0 : typeof err.code === "number" ? err.code : 1,
          stdout: String(stdout),
          stderr: String(stderr),
        }),
    );
  });

let run: GhRun = defaultRun;
/** Tests swap gh for a fake. */
export function setGhRunner(r: GhRun | null) {
  run = r ?? defaultRun;
  listed = null;
  tokens.clear();
}

let listed: { at: number; accounts: GitHubAccount[] } | null = null;

/** Accounts gh is signed in to for github.com, the active one first. */
export async function listGitHubAccounts(fresh = false): Promise<GitHubAccount[]> {
  if (!fresh && listed && Date.now() - listed.at < 30_000) return listed.accounts;
  const r = await run(["auth", "status", "--hostname", "github.com", "--json", "hosts"]);
  let accounts: GitHubAccount[] = [];
  try {
    const hosts = (
      JSON.parse(r.stdout) as {
        hosts?: Record<
          string,
          { login?: string; active?: boolean; state?: string; scopes?: string }[]
        >;
      }
    ).hosts;
    accounts = (hosts?.["github.com"] ?? [])
      .filter((a): a is { login: string; active?: boolean; state?: string; scopes?: string } =>
        Boolean(a.login),
      )
      .map((a) => ({
        login: a.login,
        active: Boolean(a.active),
        ok: a.state === "success",
        scopes: (a.scopes ?? "")
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
      }))
      .sort((a, b) => Number(b.active) - Number(a.active));
  } catch {}
  listed = { at: Date.now(), accounts };
  return accounts;
}

const choicesPath = () => join(dataDir(), "github-accounts.json");

function readChoices(): Record<string, string> {
  try {
    if (!existsSync(choicesPath())) return {};
    const raw = JSON.parse(readFileSync(choicesPath(), "utf8")) as { repos?: unknown };
    return raw.repos && typeof raw.repos === "object" ? (raw.repos as Record<string, string>) : {};
  } catch {
    return {};
  }
}

const repoKey = (owner: string, repo: string) => `${owner}/${repo}`.toLowerCase();

/** Remembers which account to use for owner/repo; null goes back to choosing by itself. */
export function saveAccountChoice(owner: string, repo: string, login: string | null) {
  const repos = readChoices();
  if (login) repos[repoKey(owner, repo)] = login;
  else delete repos[repoKey(owner, repo)];
  writeFileSync(choicesPath(), `${JSON.stringify({ repos }, null, 2)}\n`, { mode: 0o600 });
}

export function savedAccountChoice(owner: string, repo: string): string | null {
  return readChoices()[repoKey(owner, repo)] ?? null;
}

/**
 * The account gh should use for this repo: the saved choice (if still signed in), else the
 * account named like the owner, else the active one. Null when gh has no accounts.
 */
export async function accountFor(owner: string, repo: string): Promise<string | null> {
  const accounts = (await listGitHubAccounts()).filter((a) => a.ok);
  if (!accounts.length) return null;
  const saved = savedAccountChoice(owner, repo);
  const pick =
    accounts.find((a) => saved && a.login.toLowerCase() === saved.toLowerCase()) ??
    accounts.find((a) => a.login.toLowerCase() === owner.toLowerCase()) ??
    accounts.find((a) => a.active) ??
    accounts[0];
  return pick?.login ?? null;
}

const tokens = new Map<string, { at: number; token: string }>();

/** The account's own gh token, for GitHub's REST API and git over https. */
export async function tokenFor(login: string): Promise<string | null> {
  const hit = tokens.get(login);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.token;
  const r = await run(["auth", "token", "--hostname", "github.com", "--user", login]);
  const token = r.stdout.trim();
  if (r.code !== 0 || !token) return null;
  tokens.set(login, { at: Date.now(), token });
  return token;
}

/** Env that makes one gh call run as `login`, without touching gh's active account. */
export async function ghEnvFor(login: string | null): Promise<Record<string, string>> {
  if (!login) return {};
  const accounts = await listGitHubAccounts();
  // The active account needs nothing extra; keeps gh's own token refresh in charge.
  if (accounts.find((a) => a.login === login)?.active) return {};
  const token = await tokenFor(login);
  return token ? { GH_TOKEN: token } : {};
}

/** Runs gh as `login` (see ghEnvFor). */
export async function ghAs(login: string, args: string[]) {
  return run(args, await ghEnvFor(login));
}
