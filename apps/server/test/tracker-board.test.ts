import { describe, expect, it } from "vitest";
import {
  jiraGroup,
  linearGroup,
  TrackerError,
  trackerBoard,
  trackerSetStatus,
  trackerStatuses,
} from "../src/tracker-board.js";

type Seen = { url: string; init: RequestInit };

function fakeFetch(handler: (url: string, init: RequestInit) => [number, unknown]) {
  const seen: Seen[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, init: init ?? {} });
    const [status, body] = handler(url, init ?? {});
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  }) as typeof fetch;
  return { f, seen };
}

const linearEnv = { LINEAR_API_KEY: "lin_api_test" };
const jiraEnv = {
  JIRA_BASE_URL: "https://acme.atlassian.net/",
  JIRA_EMAIL: "me@acme.dev",
  JIRA_API_TOKEN: "tok",
};

describe("status groups", () => {
  it("maps Linear state types", () => {
    expect(linearGroup("triage")).toBe("backlog");
    expect(linearGroup("backlog")).toBe("backlog");
    expect(linearGroup("unstarted")).toBe("todo");
    expect(linearGroup("started")).toBe("in_progress");
    expect(linearGroup("completed")).toBe("done");
    expect(linearGroup("canceled")).toBe("canceled");
  });

  it("maps Jira status categories, with Backlog and Won't Do by name", () => {
    const s = (name: string, key: string) => ({ id: "1", name, statusCategory: { key } });
    expect(jiraGroup(s("To Do", "new"))).toBe("todo");
    expect(jiraGroup(s("Backlog", "new"))).toBe("backlog");
    expect(jiraGroup(s("In Review", "indeterminate"))).toBe("in_progress");
    expect(jiraGroup(s("Done", "done"))).toBe("done");
    expect(jiraGroup(s("Won't Do", "done"))).toBe("canceled");
  });
});

describe("Linear board", () => {
  const node = {
    id: "uuid-1",
    identifier: "ENG-12",
    title: "Fix login",
    url: "https://linear.app/acme/issue/ENG-12",
    priorityLabel: "High",
    updatedAt: "2026-12-16T10:00:00Z",
    state: { id: "s-started", name: "In Progress", type: "started", color: "#f2c94c" },
    team: { id: "t1", key: "ENG", name: "Engineering" },
  };

  it("lists assigned issues with the raw API key and a recent-done window", async () => {
    const { f, seen } = fakeFetch(() => [
      200,
      { data: { viewer: { name: "me", displayName: "Me", assignedIssues: { nodes: [node] } } } },
    ]);
    const board = await trackerBoard("linear", { fetch: f, env: linearEnv });
    expect(board.viewer).toBe("Me");
    expect(board.issues).toEqual([
      {
        id: "uuid-1",
        key: "ENG-12",
        title: "Fix login",
        url: node.url,
        status: { id: "s-started", name: "In Progress", group: "in_progress", color: "#f2c94c" },
        priority: "High",
        updatedAt: node.updatedAt,
        project: "Engineering",
      },
    ]);
    expect((seen[0]?.init.headers as Record<string, string> | undefined)?.Authorization).toBe(
      "lin_api_test",
    );
    expect(JSON.parse(String(seen[0]?.init.body)).variables).toEqual({ since: "-P14D" });
  });

  it("orders a team's statuses backlog → done and sets one", async () => {
    const { f, seen } = fakeFetch((_u, init) => {
      const q = JSON.parse(String(init.body)).query as string;
      if (q.includes("issueUpdate"))
        return [
          200,
          {
            data: {
              issueUpdate: {
                success: true,
                issue: { ...node, state: { id: "s-done", name: "Done", type: "completed" } },
              },
            },
          },
        ];
      return [
        200,
        {
          data: {
            issue: {
              team: {
                states: {
                  nodes: [
                    { id: "s-done", name: "Done", type: "completed", position: 0 },
                    { id: "s-todo", name: "Todo", type: "unstarted", position: 1 },
                    { id: "s-back", name: "Backlog", type: "backlog", position: 0 },
                  ],
                },
              },
            },
          },
        },
      ];
    });
    const deps = { fetch: f, env: linearEnv };
    const states = await trackerStatuses("linear", "uuid-1", deps);
    expect(states.map((s) => s.name)).toEqual(["Backlog", "Todo", "Done"]);
    const issue = await trackerSetStatus("linear", "uuid-1", "s-done", deps);
    expect(issue.status.group).toBe("done");
    expect(JSON.parse(String(seen[1]?.init.body)).variables).toEqual({
      id: "uuid-1",
      stateId: "s-done",
    });
  });

  it("explains a missing or rejected key", async () => {
    await expect(trackerBoard("linear", { env: {} })).rejects.toBeInstanceOf(TrackerError);
    const { f } = fakeFetch(() => [401, {}]);
    await expect(trackerBoard("linear", { fetch: f, env: linearEnv })).rejects.toThrow(
      /didn't accept the API key/,
    );
  });
});

describe("Linear assignee", () => {
  it("lists people with you first and loads someone else's or unassigned issues", async () => {
    const { f, seen } = fakeFetch(() => [
      200,
      {
        data: {
          viewer: { id: "u-me", name: "Me", displayName: "me" },
          issues: { nodes: [] },
          users: {
            nodes: [
              { id: "u-z", name: "Zoe", avatarUrl: null },
              { id: "u-me", name: "Me", isMe: true, avatarUrl: "https://a/me.png" },
              { id: "u-a", name: "Ana" },
            ],
          },
        },
      },
    ]);
    const board = await trackerBoard("linear", { fetch: f, env: linearEnv }, "u-a");
    expect(board.assignee).toBe("u-a");
    expect(board.people?.map((p) => [p.name, p.me])).toEqual([
      ["Me", true],
      ["Ana", false],
      ["Zoe", false],
    ]);
    const vars = JSON.parse(String(seen[0]?.init.body)).variables;
    expect(vars.filter.assignee).toEqual({ id: { eq: "u-a" } });
    await trackerBoard("linear", { fetch: f, env: linearEnv }, "none");
    expect(JSON.parse(String(seen[1]?.init.body)).variables.filter.assignee).toEqual({
      null: true,
    });
  });
});

describe("Jira board", () => {
  const row = {
    id: "100",
    key: "OPS-7",
    fields: {
      summary: "Rotate keys",
      status: { id: "3", name: "In Progress", statusCategory: { key: "indeterminate" } },
      priority: { name: "Medium" },
      updated: "2026-12-15T08:00:00.000+0000",
      project: { name: "Operations" },
    },
  };

  it("searches your issues with /search/jql and basic auth", async () => {
    const { f, seen } = fakeFetch((url) =>
      url.endsWith("/myself") ? [200, { displayName: "Me" }] : [200, { issues: [row] }],
    );
    const board = await trackerBoard("jira", { fetch: f, env: jiraEnv });
    expect(board.viewer).toBe("Me");
    expect(board.issues[0]).toMatchObject({
      id: "OPS-7",
      url: "https://acme.atlassian.net/browse/OPS-7",
      status: { name: "In Progress", group: "in_progress" },
      project: "Operations",
    });
    const search = seen.find((s) => s.url.includes("/search/jql"));
    expect(decodeURIComponent(search?.url ?? "")).toContain("assignee = currentUser()");
    expect((search?.init.headers as Record<string, string> | undefined)?.Authorization).toBe(
      `Basic ${Buffer.from("me@acme.dev:tok").toString("base64")}`,
    );
  });

  it("offers transitions by target status and applies one", async () => {
    const { f, seen } = fakeFetch((url, init) => {
      if (url.endsWith("/transitions") && init.method === "POST") return [204, null];
      if (url.endsWith("/transitions"))
        return [
          200,
          {
            transitions: [
              {
                id: "31",
                name: "Finish",
                to: { id: "4", name: "Done", statusCategory: { key: "done" } },
              },
              {
                id: "32",
                name: "Close",
                to: { id: "4", name: "Done", statusCategory: { key: "done" } },
              },
              {
                id: "11",
                name: "Reopen",
                to: { id: "1", name: "To Do", statusCategory: { key: "new" } },
              },
            ],
          },
        ];
      return [
        200,
        {
          ...row,
          fields: {
            ...row.fields,
            status: { id: "4", name: "Done", statusCategory: { key: "done" } },
          },
        },
      ];
    });
    const deps = { fetch: f, env: jiraEnv };
    const options = await trackerStatuses("jira", "OPS-7", deps);
    expect(options.map((o) => [o.id, o.name])).toEqual([
      ["31", "Done"],
      ["11", "To Do"],
    ]);
    const issue = await trackerSetStatus("jira", "OPS-7", "31", deps);
    expect(issue.status.group).toBe("done");
    const post = seen.find((s) => s.init.method === "POST");
    expect(JSON.parse(String(post?.init.body))).toEqual({ transition: { id: "31" } });
  });

  it("passes Jira's own error message through", async () => {
    const { f } = fakeFetch(() => [400, { errorMessages: ["Transition 99 is not valid"] }]);
    await expect(
      trackerSetStatus("jira", "OPS-7", "99", { fetch: f, env: jiraEnv }),
    ).rejects.toThrow("Jira: Transition 99 is not valid");
  });
});
