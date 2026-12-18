/**
 * "My issues" boards for Linear and Jira: the issues assigned to you, grouped by status, and
 * moving an issue to another status. Credentials come from Settings → Integrations (mirrored
 * into process.env by issue-trackers.ts) or the LINEAR_API_KEY / JIRA_* variables.
 */
import type {
  TrackerBoard,
  TrackerIssue,
  TrackerKind,
  TrackerPerson,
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
  // RIG_LINEAR_API: a stand-in Linear for tests.
  const res = await call(deps, (deps?.env ?? process.env).RIG_LINEAR_API ?? LINEAR_URL, {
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

const ISSUE_FIELDS = `id identifier title url priorityLabel updatedAt
        state { id name type color }
        team { id key name }`;
const OPEN_OR_RECENT = `{ or: [
        { state: { type: { nin: ["completed", "canceled"] } } }
        { completedAt: { gt: $since } }
      ] }`;
const PEOPLE = `users(first: 250, filter: { active: { eq: true } }) {
    nodes { id name displayName avatarUrl isMe }
  }`;

const LINEAR_BOARD = `query($since: DateTimeOrDuration!) {
  viewer {
    id
    name
    displayName
    assignedIssues(first: 150, orderBy: updatedAt, filter: ${OPEN_OR_RECENT}) {
      nodes { ${ISSUE_FIELDS} }
    }
  }
  ${PEOPLE}
}`;

/** Someone else's issues, or unassigned ones ($none). */
const LINEAR_OTHERS = `query($since: DateTimeOrDuration!, $filter: IssueFilter!) {
  viewer { id name displayName }
  issues(first: 150, orderBy: updatedAt, filter: $filter) {
    nodes { ${ISSUE_FIELDS} }
  }
  ${PEOPLE}
}`;

type LinearUser = {
  id: string;
  name: string;
  displayName?: string;
  avatarUrl?: string | null;
  isMe?: boolean;
};

function linearPeople(nodes: LinearUser[] | undefined, viewerId: string | undefined) {
  const out: TrackerPerson[] = (nodes ?? []).map((u) => ({
    id: u.id,
    name: u.name || u.displayName || u.id,
    me: Boolean(u.isMe) || u.id === viewerId,
    image: u.avatarUrl ?? null,
  }));
  return out.sort((a, b) => Number(b.me) - Number(a.me) || a.name.localeCompare(b.name));
}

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

async function linearBoard(deps?: Deps, assignee?: string): Promise<TrackerBoard> {
  const since = `-P${RECENT_DONE_DAYS}D`;
  if (assignee) {
    const data = await linear<{
      viewer: { id: string; name: string; displayName: string };
      issues: { nodes: LinearIssueNode[] };
      users?: { nodes: LinearUser[] };
    }>(deps, LINEAR_OTHERS, {
      since,
      filter: {
        assignee: assignee === "none" ? { null: true } : { id: { eq: assignee } },
        or: [
          { state: { type: { nin: ["completed", "canceled"] } } },
          { completedAt: { gt: since } },
        ],
      },
    });
    return {
      tracker: "linear",
      viewer: data.viewer.displayName || data.viewer.name,
      assignee,
      people: linearPeople(data.users?.nodes, data.viewer.id),
      issues: data.issues.nodes.map(linearIssue),
      recentDoneDays: RECENT_DONE_DAYS,
    };
  }
  const data = await linear<{
    viewer: {
      id?: string;
      name: string;
      displayName: string;
      assignedIssues: { nodes: LinearIssueNode[] };
    };
    users?: { nodes: LinearUser[] };
  }>(deps, LINEAR_BOARD, { since });
  return {
    tracker: "linear",
    viewer: data.viewer.displayName || data.viewer.name,
    ...(data.viewer.id ? { assignee: data.viewer.id } : {}),
    people: linearPeople(data.users?.nodes, data.viewer.id),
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

type JiraUser = {
  accountId: string;
  displayName?: string;
  accountType?: string;
  active?: boolean;
  avatarUrls?: Record<string, string>;
};

async function jiraBoard(deps?: Deps, assignee?: string): Promise<TrackerBoard> {
  const cfg = jiraConfig(deps);
  // The contract only lets ids made of [A-Za-z0-9:_-] through, so quoting is enough here.
  const who = !assignee
    ? "assignee = currentUser()"
    : assignee === "none"
      ? "assignee is EMPTY"
      : `assignee = "${assignee.replace(/"/g, "")}"`;
  const jql = `${who} AND (statusCategory != Done OR statusCategoryChangedDate >= -${RECENT_DONE_DAYS}d) ORDER BY updated DESC`;
  const [me, found, users] = await Promise.all([
    jira<{ displayName?: string; accountId?: string }>(deps, cfg, "/rest/api/3/myself"),
    jira<{ issues?: JiraIssueRow[] }>(
      deps,
      cfg,
      `/rest/api/3/search/jql?maxResults=100&fields=${JIRA_FIELDS}&jql=${encodeURIComponent(jql)}`,
    ),
    jira<JiraUser[]>(deps, cfg, "/rest/api/3/users/search?maxResults=200").catch(() => []),
  ]);
  const people: TrackerPerson[] = (Array.isArray(users) ? users : [])
    .filter((u) => u.accountType === "atlassian" && u.active !== false)
    .map((u) => ({
      id: u.accountId,
      name: u.displayName || u.accountId,
      me: u.accountId === me.accountId,
      image: u.avatarUrls?.["48x48"] ?? null,
    }))
    .sort((a, b) => Number(b.me) - Number(a.me) || a.name.localeCompare(b.name));
  return {
    tracker: "jira",
    viewer: me.displayName ?? null,
    ...((assignee ?? me.accountId) ? { assignee: assignee ?? me.accountId } : {}),
    people,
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

/** Issues assigned to `assignee` (a person's id, or "none"); yours when left out. */
export function trackerBoard(
  tracker: TrackerKind,
  deps?: Deps,
  assignee?: string,
): Promise<TrackerBoard> {
  return tracker === "linear" ? linearBoard(deps, assignee) : jiraBoard(deps, assignee);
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
