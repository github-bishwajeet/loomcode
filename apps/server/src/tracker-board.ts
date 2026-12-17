/**
 * "My issues" boards for Linear and Jira: the issues assigned to you, grouped by status, and
 * moving an issue to another status. Credentials come from Settings → Integrations (mirrored
 * into process.env by issue-trackers.ts) or the LINEAR_API_KEY / JIRA_* variables.
 */
import type {
  TrackerBoard,
  TrackerIssue,
  TrackerKind,
  TrackerStatus,
  TrackerStatusGroup,
} from "@rigcode/contracts";
import { resolveLinearApiKey } from "./wave-git.js";

/** A message meant for the user (bad key, no permission, …). */
export class TrackerError extends Error {}

type Deps = { fetch?: typeof fetch; env?: NodeJS.ProcessEnv };

/** Done issues stay on the board this long, so you can see what you just finished. */
export const RECENT_DONE_DAYS = 14;
const TIMEOUT_MS = 20_000;

async function call(deps: Deps | undefined, url: string, init: RequestInit): Promise<Response> {
  const doFetch = deps?.fetch ?? globalThis.fetch;
  try {
    return await doFetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    const name = (e as Error).name;
    throw new TrackerError(
      name === "TimeoutError" || name === "AbortError"
        ? `${new URL(url).host} didn't answer in time`
        : `Couldn't reach ${new URL(url).host}: ${(e as Error).message}`,
    );
  }
}

// ---------- Linear ----------

const LINEAR_URL = "https://api.linear.app/graphql";

/** Linear state type → board group. Exported for tests. */
export function linearGroup(type: string | null | undefined): TrackerStatusGroup {
  switch (type) {
    case "started":
      return "in_progress";
    case "completed":
      return "done";
    case "canceled":
      return "canceled";
    case "backlog":
    case "triage":
      return "backlog";
    default:
      return "todo";
  }
}

async function linear<T>(deps: Deps | undefined, query: string, variables: object): Promise<T> {
  const key = resolveLinearApiKey(deps?.env ?? process.env);
  if (!key) throw new TrackerError("Add a Linear API key in Settings → Integrations first.");
  const res = await call(deps, LINEAR_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: key },
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401 || res.status === 403)
    throw new TrackerError(
      "Linear didn't accept the API key. Check it in Settings → Integrations.",
    );
  const body = (await res.json().catch(() => ({}))) as {
    data?: T;
    errors?: { message?: string }[];
  };
  if (body.errors?.length || !body.data)
    throw new TrackerError(
      `Linear: ${body.errors?.[0]?.message ?? `request failed (${res.status})`}`,
    );
  return body.data;
}

type LinearState = { id: string; name: string; type: string; color?: string; position?: number };
type LinearIssueNode = {
  id: string;
  identifier: string;
  title: string;
  url: string;
  priorityLabel?: string | null;
  updatedAt: string;
  state: LinearState;
  team: { id: string; key: string; name: string };
};

const LINEAR_BOARD = `query($since: DateTimeOrDuration!) {
  viewer {
    name
    displayName
    assignedIssues(
      first: 150
      orderBy: updatedAt
      filter: { or: [
        { state: { type: { nin: ["completed", "canceled"] } } }
        { completedAt: { gt: $since } }
      ] }
    ) {
      nodes {
        id identifier title url priorityLabel updatedAt
        state { id name type color }
        team { id key name }
      }
    }
  }
}`;

function linearStatus(s: LinearState): TrackerStatus {
  return { id: s.id, name: s.name, group: linearGroup(s.type), color: s.color ?? null };
}

function linearIssue(n: LinearIssueNode): TrackerIssue {
  return {
    id: n.id,
    key: n.identifier,
    title: n.title,
    url: n.url,
    status: linearStatus(n.state),
    priority: n.priorityLabel && n.priorityLabel !== "No priority" ? n.priorityLabel : null,
    updatedAt: n.updatedAt,
    project: n.team.name,
  };
}

async function linearBoard(deps?: Deps): Promise<TrackerBoard> {
  const data = await linear<{
    viewer: {
      name: string;
      displayName: string;
      assignedIssues: { nodes: LinearIssueNode[] };
    };
  }>(deps, LINEAR_BOARD, { since: `-P${RECENT_DONE_DAYS}D` });
  return {
    tracker: "linear",
    viewer: data.viewer.displayName || data.viewer.name,
    issues: data.viewer.assignedIssues.nodes.map(linearIssue),
    recentDoneDays: RECENT_DONE_DAYS,
  };
}

async function linearStatuses(deps: Deps | undefined, issueId: string): Promise<TrackerStatus[]> {
  const data = await linear<{
    issue: { team: { states: { nodes: LinearState[] } } } | null;
  }>(
    deps,
    `query($id: String!) { issue(id: $id) { team { states { nodes { id name type color position } } } } }`,
    { id: issueId },
  );
  if (!data.issue) throw new TrackerError("Linear couldn't find that issue anymore.");
  const order: TrackerStatusGroup[] = ["backlog", "todo", "in_progress", "done", "canceled"];
  return data.issue.team.states.nodes
    .map((s) => ({ s, status: linearStatus(s) }))
    .sort(
      (a, b) =>
        order.indexOf(a.status.group) - order.indexOf(b.status.group) ||
        (a.s.position ?? 0) - (b.s.position ?? 0),
    )
    .map((x) => x.status);
}

async function linearSetStatus(
  deps: Deps | undefined,
  issueId: string,
  statusId: string,
): Promise<TrackerIssue> {
  const data = await linear<{
    issueUpdate: { success: boolean; issue: LinearIssueNode | null };
  }>(
    deps,
    `mutation($id: String!, $stateId: String!) {
      issueUpdate(id: $id, input: { stateId: $stateId }) {
        success
        issue { id identifier title url priorityLabel updatedAt state { id name type color } team { id key name } }
      }
    }`,
    { id: issueId, stateId: statusId },
  );
  if (!data.issueUpdate.success || !data.issueUpdate.issue)
    throw new TrackerError("Linear didn't change the status.");
  return linearIssue(data.issueUpdate.issue);
}

// ---------- Jira ----------

type JiraConfig = { base: string; auth: string };

function jiraConfig(deps?: Deps): JiraConfig {
  const env = deps?.env ?? process.env;
  const base = env.JIRA_BASE_URL?.trim().replace(/\/+$/, "") || "";
  const email = env.JIRA_EMAIL?.trim() || "";
  const token = env.JIRA_API_TOKEN?.trim() || "";
  if (!base || !email || !token)
    throw new TrackerError("Add your Jira site, email and API token in Settings → Integrations.");
  return { base, auth: `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}` };
}

async function jira<T>(
  deps: Deps | undefined,
  cfg: JiraConfig,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await call(deps, `${cfg.base}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Accept: "application/json",
      Authorization: cfg.auth,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 401)
    throw new TrackerError(
      "Jira didn't accept the email and API token. Check them in Settings → Integrations.",
    );
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as
    | (T & { errorMessages?: string[]; errors?: Record<string, string> })
    | null;
  if (!res.ok) {
    const msg =
      body?.errorMessages?.[0] ??
      Object.values(body?.errors ?? {})[0] ??
      `request failed (${res.status})`;
    throw new TrackerError(`Jira: ${msg}`);
  }
  return body as T;
}

type JiraStatus = {
  id: string;
  name: string;
  statusCategory?: { key?: string; colorName?: string } | null;
};

/** Jira status → board group. Jira has no backlog category; a status named Backlog counts. Exported for tests. */
export function jiraGroup(s: JiraStatus): TrackerStatusGroup {
  const cat = s.statusCategory?.key;
  if (cat === "done") return /cancel|won'?t|reject|declin/i.test(s.name) ? "canceled" : "done";
  if (cat === "indeterminate") return "in_progress";
  return /backlog/i.test(s.name) ? "backlog" : "todo";
}

function jiraStatus(s: JiraStatus): TrackerStatus {
  return { id: s.id, name: s.name, group: jiraGroup(s), color: null };
}

type JiraIssueRow = {
  id: string;
  key: string;
  fields: {
    summary?: string;
    status: JiraStatus;
    priority?: { name?: string } | null;
    updated?: string;
    project?: { name?: string } | null;
  };
};

function jiraIssue(cfg: JiraConfig, r: JiraIssueRow): TrackerIssue {
  return {
    id: r.key,
    key: r.key,
    title: r.fields.summary ?? "",
    url: `${cfg.base}/browse/${encodeURIComponent(r.key)}`,
    status: jiraStatus(r.fields.status),
    priority: r.fields.priority?.name ?? null,
    updatedAt: r.fields.updated ?? null,
    project: r.fields.project?.name ?? null,
  };
}

const JIRA_FIELDS = "summary,status,priority,updated,project";

async function jiraBoard(deps?: Deps): Promise<TrackerBoard> {
  const cfg = jiraConfig(deps);
  const jql = `assignee = currentUser() AND (statusCategory != Done OR statusCategoryChangedDate >= -${RECENT_DONE_DAYS}d) ORDER BY updated DESC`;
  const [me, found] = await Promise.all([
    jira<{ displayName?: string }>(deps, cfg, "/rest/api/3/myself"),
    jira<{ issues?: JiraIssueRow[] }>(
      deps,
      cfg,
      `/rest/api/3/search/jql?maxResults=100&fields=${JIRA_FIELDS}&jql=${encodeURIComponent(jql)}`,
    ),
  ]);
  return {
    tracker: "jira",
    viewer: me.displayName ?? null,
    issues: (found.issues ?? []).map((r) => jiraIssue(cfg, r)),
    recentDoneDays: RECENT_DONE_DAYS,
  };
}

type JiraTransition = { id: string; name: string; to: JiraStatus };

async function jiraStatuses(deps: Deps | undefined, key: string): Promise<TrackerStatus[]> {
  const cfg = jiraConfig(deps);
  const res = await jira<{ transitions?: JiraTransition[] }>(
    deps,
    cfg,
    `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`,
  );
  // Jira moves issues through transitions, not straight to a status: the transition id is what
  // gets sent back, labelled with the status it leads to.
  const seen = new Set<string>();
  const out: TrackerStatus[] = [];
  for (const t of res.transitions ?? []) {
    if (seen.has(t.to.id)) continue;
    seen.add(t.to.id);
    out.push({ ...jiraStatus(t.to), id: t.id });
  }
  return out;
}

async function jiraSetStatus(
  deps: Deps | undefined,
  key: string,
  transitionId: string,
): Promise<TrackerIssue> {
  const cfg = jiraConfig(deps);
  const path = `/rest/api/3/issue/${encodeURIComponent(key)}`;
  await jira(deps, cfg, `${path}/transitions`, {
    method: "POST",
    body: { transition: { id: transitionId } },
  });
  const row = await jira<JiraIssueRow>(deps, cfg, `${path}?fields=${JIRA_FIELDS}`);
  return jiraIssue(cfg, row);
}

// ---------- Entry points ----------

export function trackerBoard(tracker: TrackerKind, deps?: Deps): Promise<TrackerBoard> {
  return tracker === "linear" ? linearBoard(deps) : jiraBoard(deps);
}

/** Statuses the issue can move to (Jira: its available transitions). */
export function trackerStatuses(
  tracker: TrackerKind,
  issueId: string,
  deps?: Deps,
): Promise<TrackerStatus[]> {
  return tracker === "linear" ? linearStatuses(deps, issueId) : jiraStatuses(deps, issueId);
}

export function trackerSetStatus(
  tracker: TrackerKind,
  issueId: string,
  statusId: string,
  deps?: Deps,
): Promise<TrackerIssue> {
  return tracker === "linear"
    ? linearSetStatus(deps, issueId, statusId)
    : jiraSetStatus(deps, issueId, statusId);
}
