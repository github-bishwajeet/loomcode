import { execFile } from "node:child_process";
import type {
  ForgeKind,
  ForgeListResult,
  ForgeRemote,
  IssueLink,
  IssuesListResult,
  IssueTrackerKind,
  PrStack,
  PrStackEntry,
  PrStackListResult,
  ReposListResult,
} from "@rigcode/contracts";
import { findBinary } from "./agents/detect.js";
import { listRemotes } from "./git.js";
import { ghEnvForCwd } from "./github.js";

const KIND_LABEL: Record<ForgeKind, string> = {
  github: "GitHub",
  gitlab: "GitLab",
  bitbucket: "Bitbucket",
  other: "Other",
};

/** Classify a remote host into a forge kind. Exported for tests. */
export function classifyForgeHost(host: string): ForgeKind {
  const h = host.trim().toLowerCase();
  if (!h) return "other";
  if (h === "github.com" || h.endsWith(".github.com")) return "github";
  if (h === "gitlab.com" || h.endsWith(".gitlab.com") || h.startsWith("gitlab.")) return "gitlab";
  if (h === "bitbucket.org" || h.endsWith(".bitbucket.org") || h.startsWith("bitbucket."))
    return "bitbucket";
  return "other";
}

/** Pull host + path from https / ssh / scp-like git remote URLs. Exported for tests. */
export function parseForgeRemoteUrl(raw: string): { host: string; path: string } | null {
  const url = raw.trim();
  if (!url) return null;

  // scp-like: git@host:owner/repo.git
  const scp = /^[^@\s/]+@([^:/\s]+):(.+)$/.exec(url);
  if (scp?.[1] && scp[2]) {
    return { host: scp[1].toLowerCase(), path: scp[2].replace(/^\//, "") };
  }

  try {
    const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url) ? url : `https://${url}`;
    const u = new URL(withScheme);
    const host = u.hostname.toLowerCase();
    if (!host) return null;
    return { host, path: u.pathname.replace(/^\//, "") };
  } catch {
    return null;
  }
}

function ownerRepoFromPath(path: string): { owner: string | null; repo: string | null } {
  const clean = path
    .replace(/\.git\/?$/i, "")
    .replace(/\/+$/, "")
    .replace(/^\/+/, "");
  const parts = clean.split("/").filter(Boolean);
  if (parts.length >= 2) {
    return { owner: parts.slice(0, -1).join("/"), repo: parts[parts.length - 1]! };
  }
  if (parts.length === 1) return { owner: null, repo: parts[0]! };
  return { owner: null, repo: null };
}

/** Classify a git remote URL into a ForgeRemote shape (without id / isOrigin). Exported for tests. */
export function classifyForgeUrl(raw: string): Omit<ForgeRemote, "id" | "isOrigin" | "label"> & {
  label: string;
} {
  const parsed = parseForgeRemoteUrl(raw);
  if (!parsed) {
    return {
      kind: "other",
      label: KIND_LABEL.other,
      host: "unknown",
      owner: null,
      repo: null,
      url: raw.trim() || null,
    };
  }
  const kind = classifyForgeHost(parsed.host);
  const { owner, repo } = ownerRepoFromPath(parsed.path);
  return {
    kind,
    label: kind === "other" ? parsed.host : KIND_LABEL[kind],
    host: parsed.host,
    owner,
    repo,
    url: raw.trim() || null,
  };
}

function toForgeRemote(name: string, url: string): ForgeRemote {
  const classified = classifyForgeUrl(url);
  return {
    id: name,
    kind: classified.kind,
    label: classified.label,
    host: classified.host,
    owner: classified.owner,
    repo: classified.repo,
    url: classified.url,
    isOrigin: name === "origin",
  };
}

/** Detect forge remotes for a project checkout from `git remote -v`. */
export async function listForges(opts?: {
  /** Absolute path to the project (or worktree) to inspect. */
  cwd?: string;
  projectId?: string;
  refresh?: boolean;
}): Promise<ForgeListResult> {
  void opts?.projectId;
  void opts?.refresh;
  const cwd = opts?.cwd?.trim();
  if (!cwd) {
    return { forges: [], implemented: true };
  }
  try {
    const remotes = await listRemotes(cwd);
    const forges = remotes.map((r) => toForgeRemote(r.name, r.url));
    // Deterministic: origin first, then name — `git remote -v` order varies by git version.
    forges.sort((a, b) => {
      if (a.isOrigin !== b.isOrigin) return a.isOrigin ? -1 : 1;
      return a.id.localeCompare(b.id);
    });
    return { forges, implemented: true };
  } catch {
    return { forges: [], implemented: true };
  }
}

type GhOut = { code: number; stdout: string; stderr: string };

/** Injectable deps for `listIssues` / `listPrStacks` (tests mock `gh` / fetch / env). */
export type ListIssuesDeps = {
  resolveGh?: () => string | null;
  execGh?: (bin: string, args: string[], cwd: string) => Promise<GhOut>;
  /** Override `fetch` for Linear / Jira soft paths (tests). */
  fetch?: typeof fetch;
  /** Override env lookup (tests); defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
};

/** Same injectable shape as issues — shared `gh` mock in tests. */
export type ListPrStacksDeps = ListIssuesDeps;

type GhIssueRow = {
  number?: number;
  title?: string;
  url?: string;
  state?: string;
};

function emptyIssues(tracker: IssueTrackerKind): IssuesListResult {
  return { issues: [], tracker, implemented: true };
}

async function defaultExecGh(bin: string, args: string[], cwd: string): Promise<GhOut> {
  // The account picked for this repo in the GitHub window, not just gh's active one.
  const account = await ghEnvForCwd(cwd).catch(() => ({}));
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        cwd,
        timeout: 20_000,
        maxBuffer: 8 * 1024 * 1024,
        env: {
          ...process.env,
          GH_PROMPT_DISABLED: "1",
          NO_COLOR: "1",
          GIT_TERMINAL_PROMPT: "0",
          ...account,
        },
      },
      (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { killed?: boolean }) | null;
        if (e?.code === "ENOENT") return reject(new Error(`${bin} isn't installed`));
        if (e?.killed) return reject(new Error(`${bin} took too long and was stopped`));
        resolve({
          code: e ? (typeof e.code === "number" ? e.code : 1) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
        });
      },
    );
  });
}

/** Prefer `owner/repo#N` ids when the issue URL is a GitHub issues URL. */
function githubIssueId(number: number, url: string | null): string {
  if (url) {
    const m = /github\.com\/([^/]+)\/([^/]+)\/issues\/\d+/i.exec(url);
    if (m?.[1] && m[2]) return `github:${m[1]}/${m[2]}#${number}`.slice(0, 128);
  }
  return `github:#${number}`;
}

/** Map `gh issue list --json` rows to IssueLink[]. Exported for tests. */
export function parseGhIssueList(stdout: string): IssueLink[] {
  let rows: unknown;
  try {
    rows = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const out: IssueLink[] = [];
  for (const raw of rows) {
    const row = raw as GhIssueRow;
    const n = typeof row.number === "number" && Number.isFinite(row.number) ? row.number : null;
    if (n === null || n <= 0) continue;
    const state =
      typeof row.state === "string" && row.state.trim() ? row.state.trim().toLowerCase() : null;
    const url = typeof row.url === "string" ? row.url : null;
    out.push({
      id: githubIssueId(n, url),
      tracker: "github",
      key: `#${n}`,
      title: typeof row.title === "string" ? row.title.slice(0, 500) : null,
      url,
      state,
    });
  }
  return out;
}

const LINEAR_GRAPHQL_URL = "https://api.linear.app/graphql";

const LINEAR_ISSUES_QUERY = `
query Issues($first: Int!, $filter: IssueFilter) {
  issues(first: $first, filter: $filter) {
    nodes {
      id
      identifier
      title
      url
      state { name }
    }
  }
}
`.trim();

type LinearIssueNode = {
  id?: string;
  identifier?: string;
  title?: string;
  url?: string;
  state?: { name?: string } | null;
};

/** Resolve Linear API key from env. Prefers `LINEAR_API_KEY`, then `RIG_LINEAR_API_KEY`. */
export function resolveLinearApiKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = env.LINEAR_API_KEY?.trim() || env.RIG_LINEAR_API_KEY?.trim() || "";
  return key || null;
}

/** Map Linear GraphQL `issues.nodes` to IssueLink[]. Exported for tests. */
export function parseLinearIssueNodes(nodes: unknown): IssueLink[] {
  if (!Array.isArray(nodes)) return [];
  const out: IssueLink[] = [];
  for (const raw of nodes) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as LinearIssueNode;
    const identifier =
      typeof row.identifier === "string" && row.identifier.trim() ? row.identifier.trim() : null;
    const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : null;
    if (!identifier && !id) continue;
    const key = (identifier ?? id!).slice(0, 64);
    const stateName =
      typeof row.state?.name === "string" && row.state.name.trim() ? row.state.name.trim() : null;
    out.push({
      id: `linear:${identifier ?? id}`.slice(0, 128),
      tracker: "linear",
      key,
      title: typeof row.title === "string" ? row.title.slice(0, 500) : null,
      url: typeof row.url === "string" ? row.url : null,
      state: stateName,
    });
  }
  return out;
}

/**
 * Query Linear GraphQL `issues` when an API key is present.
 * Returns null when no key (caller should skip). Soft-fails to empty linear on errors.
 */
export async function listLinearIssues(
  opts?: { query?: string },
  deps?: Pick<ListIssuesDeps, "fetch" | "env">,
): Promise<IssuesListResult | null> {
  const env = deps?.env ?? process.env;
  const apiKey = resolveLinearApiKey(env);
  if (!apiKey) return null;

  const doFetch = deps?.fetch ?? globalThis.fetch;
  if (typeof doFetch !== "function") return emptyIssues("linear");

  const q = opts?.query?.trim();
  const variables: { first: number; filter?: { title: { containsIgnoreCase: string } } } = {
    first: 50,
  };
  if (q) variables.filter = { title: { containsIgnoreCase: q } };

  try {
    const res = await doFetch(LINEAR_GRAPHQL_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: apiKey,
      },
      body: JSON.stringify({ query: LINEAR_ISSUES_QUERY, variables }),
    });
    if (!res.ok) return emptyIssues("linear");
    const body = (await res.json()) as {
      data?: { issues?: { nodes?: unknown } };
      errors?: unknown[];
    };
    if (body.errors?.length) return emptyIssues("linear");
    return {
      issues: parseLinearIssueNodes(body.data?.issues?.nodes),
      tracker: "linear",
      implemented: true,
    };
  } catch {
    return emptyIssues("linear");
  }
}

type JiraSearchIssue = {
  id?: string;
  key?: string;
  fields?: {
    summary?: string;
    status?: { name?: string } | null;
  } | null;
};

/** Map Jira `/rest/api/3/search/jql` issues to IssueLink[]. Exported for tests. */
export function parseJiraSearchIssues(issues: unknown, baseUrl: string): IssueLink[] {
  if (!Array.isArray(issues)) return [];
  const base = baseUrl.replace(/\/+$/, "");
  const out: IssueLink[] = [];
  for (const raw of issues) {
    const row = raw as JiraSearchIssue;
    const key = typeof row.key === "string" && row.key.trim() ? row.key.trim() : null;
    if (!key) continue;
    const state =
      typeof row.fields?.status?.name === "string" && row.fields.status.name.trim()
        ? row.fields.status.name.trim()
        : null;
    out.push({
      id: `jira:${key}`.slice(0, 128),
      tracker: "jira",
      key: key.slice(0, 64),
      title: typeof row.fields?.summary === "string" ? row.fields.summary.slice(0, 500) : null,
      url: `${base}/browse/${encodeURIComponent(key)}`,
      state,
    });
  }
  return out;
}

/**
 * Thin Jira Cloud search stub when `JIRA_API_TOKEN` + `JIRA_BASE_URL` + `JIRA_EMAIL` are set.
 * Returns null when env incomplete (caller skips). Soft-fails to empty jira on errors.
 */
export async function listJiraIssues(
  opts?: { query?: string },
  deps?: Pick<ListIssuesDeps, "fetch" | "env">,
): Promise<IssuesListResult | null> {
  const env = deps?.env ?? process.env;
  const token = env.JIRA_API_TOKEN?.trim() || "";
  const baseUrl = env.JIRA_BASE_URL?.trim() || "";
  const email = env.JIRA_EMAIL?.trim() || "";
  if (!token || !baseUrl || !email) return null;

  const doFetch = deps?.fetch ?? globalThis.fetch;
  if (typeof doFetch !== "function") return emptyIssues("jira");

  const q = opts?.query?.trim();
  // Cheap JQL: free-text when query present, else recently updated.
  const jql = q
    ? `text ~ "${q.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}" ORDER BY updated DESC`
    : // /search/jql refuses unbounded queries.
      "updated >= -90d ORDER BY updated DESC";
  const url =
    `${baseUrl.replace(/\/+$/, "")}/rest/api/3/search/jql` +
    `?maxResults=50&fields=summary,status` +
    `&jql=${encodeURIComponent(jql)}`;
  const auth = Buffer.from(`${email}:${token}`).toString("base64");

  try {
    const res = await doFetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Basic ${auth}`,
      },
    });
    if (!res.ok) return emptyIssues("jira");
    const body = (await res.json()) as { issues?: unknown };
    return {
      issues: parseJiraSearchIssues(body.issues, baseUrl),
      tracker: "jira",
      implemented: true,
    };
  } catch {
    return emptyIssues("jira");
  }
}

/**
 * Try GitHub Issues via `gh` when cwd has a GitHub origin.
 * Returns a result only when `gh` is present and exits 0; otherwise null (fall through).
 */
async function tryListGithubIssues(
  opts: { cwd: string; query?: string },
  deps?: ListIssuesDeps,
): Promise<IssuesListResult | null> {
  let remotes: Awaited<ReturnType<typeof listRemotes>>;
  try {
    remotes = await listRemotes(opts.cwd);
  } catch {
    return null;
  }

  const origin = remotes.find((r) => r.name === "origin") ?? remotes[0];
  if (!origin) return null;

  const classified = classifyForgeUrl(origin.url);
  if (classified.kind !== "github") return null;

  const resolveGh = deps?.resolveGh ?? (() => findBinary(["gh"]));
  const gh = resolveGh();
  if (!gh) return null;

  const args = ["issue", "list", "--json", "number,title,url,state", "--limit", "50"];
  if (classified.owner && classified.repo) {
    args.push("--repo", `${classified.owner}/${classified.repo}`);
  }
  const q = opts.query?.trim();
  if (q) args.push("--search", q);

  try {
    const execGh = deps?.execGh ?? defaultExecGh;
    const r = await execGh(gh, args, opts.cwd);
    if (r.code !== 0) return null;
    return {
      issues: parseGhIssueList(r.stdout),
      tracker: "github",
      implemented: true,
    };
  } catch {
    return null;
  }
}

/**
 * List issues for a project.
 * Priority: GitHub (origin + working `gh`) → Linear (API key) → Jira (env stub) → empty none.
 * Soft-fails never throw. Missing Linear/Jira keys skip those paths silently.
 */
export async function listIssues(
  opts?: {
    cwd?: string;
    projectId?: string;
    query?: string;
  },
  deps?: ListIssuesDeps,
): Promise<IssuesListResult> {
  void opts?.projectId;
  const cwd = opts?.cwd?.trim();
  const query = opts?.query;

  if (cwd) {
    const github = await tryListGithubIssues({ cwd, query }, deps);
    if (github) return github;
  }

  const linear = await listLinearIssues({ query }, deps);
  if (linear) return linear;

  const jira = await listJiraIssues({ query }, deps);
  if (jira) return jira;

  return emptyIssues("none");
}

type GhPrRow = {
  number?: number;
  title?: string;
  url?: string;
  headRefName?: string;
  baseRefName?: string;
  state?: string;
  isDraft?: boolean;
};

function emptyPrStacks(): PrStackListResult {
  return { stacks: [], implemented: true };
}

function mapPrState(row: GhPrRow): PrStackEntry["state"] {
  if (row.isDraft === true) return "draft";
  const s = typeof row.state === "string" ? row.state.trim().toLowerCase() : "";
  if (s === "open") return "open";
  if (s === "closed") return "closed";
  if (s === "merged") return "merged";
  return "unknown";
}

/** Map `gh pr list --json` rows to PrStackEntry[]. Exported for tests. */
export function parseGhPrList(stdout: string): PrStackEntry[] {
  let rows: unknown;
  try {
    rows = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const out: PrStackEntry[] = [];
  for (const raw of rows) {
    const row = raw as GhPrRow;
    const branch =
      typeof row.headRefName === "string" && row.headRefName.trim() ? row.headRefName.trim() : null;
    if (!branch) continue;
    const n = typeof row.number === "number" && Number.isFinite(row.number) ? row.number : null;
    out.push({
      number: n !== null && n > 0 ? n : null,
      branch: branch.slice(0, 255),
      title: typeof row.title === "string" ? row.title.slice(0, 500) : null,
      url: typeof row.url === "string" ? row.url : null,
      base:
        typeof row.baseRefName === "string" && row.baseRefName.trim()
          ? row.baseRefName.trim().slice(0, 255)
          : null,
      state: mapPrState(row),
    });
  }
  return out;
}

/**
 * Group open PRs into stacks by base→head chains.
 * A stack is a chain of length ≥ 2 (PR whose base is another PR's head).
 * Singles targeting main/master alone are not stacks.
 * Exported for tests.
 */
export function buildPrStacksFromEntries(
  entries: PrStackEntry[],
  opts?: { projectId?: string; forge?: ForgeKind },
): PrStack[] {
  if (entries.length === 0) return [];

  const byHead = new Map<string, PrStackEntry>();
  for (const e of entries) {
    // Prefer first occurrence if duplicate heads (shouldn't happen for open PRs).
    if (!byHead.has(e.branch)) byHead.set(e.branch, e);
  }

  const headNames = new Set(byHead.keys());

  // Roots: PRs whose base is not another open PR's head (typically main/master).
  const roots: PrStackEntry[] = [];
  for (const e of byHead.values()) {
    if (!e.base || !headNames.has(e.base)) roots.push(e);
  }
  // Stable: lower PR number first, then branch name.
  roots.sort((a, b) => {
    const an = a.number ?? Number.MAX_SAFE_INTEGER;
    const bn = b.number ?? Number.MAX_SAFE_INTEGER;
    if (an !== bn) return an - bn;
    return a.branch.localeCompare(b.branch);
  });

  const used = new Set<string>();
  const stacks: PrStack[] = [];

  for (const root of roots) {
    if (used.has(root.branch)) continue;
    const chain: PrStackEntry[] = [];
    let cur: PrStackEntry | undefined = root;
    while (cur) {
      if (used.has(cur.branch)) break;
      used.add(cur.branch);
      chain.push(cur);
      // Next in stack: open PR whose base is this PR's head (lowest number if ambiguous).
      const children = [...byHead.values()]
        .filter((c) => !used.has(c.branch) && c.base === cur!.branch)
        .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
      cur = children[0];
    }

    if (chain.length < 2) continue;

    const first = chain[0]!;
    const last = chain[chain.length - 1]!;
    const idParts = chain.map((e) => (e.number != null ? String(e.number) : e.branch));
    const id = `stack:${idParts.join("→")}`.slice(0, 128);
    const label =
      first.number != null && last.number != null
        ? `#${first.number}→#${last.number}`
        : `${first.branch}→${last.branch}`;

    stacks.push({
      id,
      label: label.slice(0, 200),
      projectId: opts?.projectId ?? null,
      forge: opts?.forge,
      entries: chain,
    });
  }

  return stacks;
}

/**
 * List PR stacks for a project. GitHub via `gh pr list` + base→head chain heuristic;
 * otherwise empty with implemented: true. Soft-fails never throw.
 */
export async function listPrStacks(
  opts?: {
    cwd?: string;
    projectId?: string;
    threadId?: string;
  },
  deps?: ListPrStacksDeps,
): Promise<PrStackListResult> {
  void opts?.threadId;
  const cwd = opts?.cwd?.trim();
  if (!cwd) return emptyPrStacks();

  let remotes: Awaited<ReturnType<typeof listRemotes>>;
  try {
    remotes = await listRemotes(cwd);
  } catch {
    return emptyPrStacks();
  }

  const origin = remotes.find((r) => r.name === "origin") ?? remotes[0];
  if (!origin) return emptyPrStacks();

  const classified = classifyForgeUrl(origin.url);
  if (classified.kind !== "github") return emptyPrStacks();

  const resolveGh = deps?.resolveGh ?? (() => findBinary(["gh"]));
  const gh = resolveGh();
  if (!gh) return emptyPrStacks();

  const args = [
    "pr",
    "list",
    "--state",
    "open",
    "--json",
    "number,title,url,headRefName,baseRefName,state,isDraft",
    "--limit",
    "100",
  ];
  if (classified.owner && classified.repo) {
    args.push("--repo", `${classified.owner}/${classified.repo}`);
  }

  try {
    const execGh = deps?.execGh ?? defaultExecGh;
    const r = await execGh(gh, args, cwd);
    if (r.code !== 0) return emptyPrStacks();
    const entries = parseGhPrList(r.stdout);
    return {
      stacks: buildPrStacksFromEntries(entries, {
        projectId: opts?.projectId,
        forge: "github",
      }),
      implemented: true,
    };
  } catch {
    return emptyPrStacks();
  }
}

/** Project row needed to build multi-repo roots (from Store.listProjects). */
export type ReposListProject = {
  id: string;
  name: string;
  path: string;
};

const RIG_PROJECTS_WORKSPACE_ID = "rig-projects";
const RIG_PROJECTS_WORKSPACE_LABEL = "Rig projects";

/**
 * Build MultiRepoWorkspace(s) from Rig's open projects.
 * Soft-fails to an empty list when there are no projects (still `implemented: true`).
 */
export function listRepos(opts?: {
  refresh?: boolean;
  projects?: ReposListProject[];
}): ReposListResult {
  const projects = opts?.projects ?? [];
  if (projects.length === 0) {
    return { workspaces: [], implemented: true };
  }

  return {
    implemented: true,
    workspaces: [
      {
        id: RIG_PROJECTS_WORKSPACE_ID,
        label: RIG_PROJECTS_WORKSPACE_LABEL,
        roots: projects.map((p) => ({
          id: p.id,
          path: p.path,
          label: p.name,
          projectId: p.id,
          online: null,
        })),
      },
    ],
  };
}
