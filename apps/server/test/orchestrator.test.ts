import { chmodSync, mkdirSync, mkdtempSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ServerMessage, Thread, ThreadEvent } from "@rigcode/contracts";
import { describe, expect, it } from "vitest";
import { isAllowedOrigin } from "../src/http.js";
import { Orchestrator, type OrchestratorOptions } from "../src/orchestrator.js";
import { fakeProvider } from "../src/providers/fake.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { Store } from "../src/store.js";

/** Claude and Codex both run the fake adapter; nothing else is supported. */
const registry = () =>
  new ProviderRegistry({ claude: fakeProvider, codex: { ...fakeProvider, name: "Codex" } }, []);

function setup(opts: OrchestratorOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), "rig-test-"));
  const store = new Store(join(dir, "t.db"));
  const sent: ServerMessage[] = [];
  const orch = new Orchestrator(store, registry(), (m) => sent.push(m), opts);
  return { dir, store, sent, orch };
}

const waitIdle = async (orch: Orchestrator, id: string) => {
  for (let i = 0; i < 200 && orch.isRunning(id); i++) await new Promise((r) => setTimeout(r, 5));
};
const types = (events: ThreadEvent[]) => events.map((e) => e.type);

async function newThread(o: ReturnType<typeof setup>, extra: Record<string, unknown> = {}) {
  const project = (await o.orch.handle({ type: "project.add", path: o.dir })) as { id: string };
  return (await o.orch.handle({
    type: "thread.create",
    projectId: project.id,
    ...extra,
  })) as Thread;
}

const waitFor = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
};
const pendingApproval = async (o: ReturnType<typeof setup>, threadId: string) => {
  let req: ThreadEvent | undefined;
  await waitFor(() => {
    req = o.store.eventsAfter(threadId, 0).find((e) => e.type === "approval.requested");
    return !!req;
  });
  return req as Extract<ThreadEvent, { type: "approval.requested" }>;
};

describe("orchestrator", () => {
  it("runs a turn and persists ordered events", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "hello" });
    await waitIdle(o.orch, t.id);
    const events = o.store.eventsAfter(t.id, 0);
    expect(types(events)).toEqual([
      "user.message",
      "turn.started",
      "session.init",
      "assistant.text",
      "turn.completed",
    ]);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(o.store.getThread(t.id)).toMatchObject({
      status: "idle",
      title: "hello",
      sessionId: "fake-session",
    });
    expect(o.sent.some((m) => m.type === "delta")).toBe(true);
  });

  it("replays only events after a given seq", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "hi" });
    await waitIdle(o.orch, t.id);
    const replay = (await o.orch.handle({
      type: "thread.history",
      threadId: t.id,
      afterSeq: 3,
    })) as ThreadEvent[];
    expect(replay.map((e) => e.seq)).toEqual([4, 5]);
  });

  it("waits for approval and records the decision", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "use a tool" });
    await new Promise((r) => setTimeout(r, 10));
    const req = o.store.eventsAfter(t.id, 0).find((e) => e.type === "approval.requested");
    expect(req).toBeDefined();
    await o.orch.handle({
      type: "approval.respond",
      threadId: t.id,
      approvalId: (req as { approvalId: string }).approvalId,
      decision: "allow",
    });
    await waitIdle(o.orch, t.id);
    const ev = types(o.store.eventsAfter(t.id, 0));
    expect(ev).toContain("approval.resolved");
    expect(ev).toContain("tool.result");
    expect(ev.at(-1)).toBe("turn.completed");
  });

  it("auto mode skips approvals", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "thread.setMode", threadId: t.id, mode: "auto" });
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "use a tool" });
    await waitIdle(o.orch, t.id);
    expect(types(o.store.eventsAfter(t.id, 0))).not.toContain("approval.requested");
  });

  it("interrupts a running turn", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "slow" });
    await expect(
      o.orch.handle({ type: "turn.send", threadId: t.id, text: "again" }),
    ).rejects.toThrow(/already running/);
    await o.orch.handle({ type: "turn.interrupt", threadId: t.id });
    await waitIdle(o.orch, t.id);
    const last = o.store.eventsAfter(t.id, 0).at(-1);
    expect(last).toMatchObject({ type: "turn.completed", outcome: "interrupted" });
  });

  it("reports provider errors as a completed turn", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "fail" });
    await waitIdle(o.orch, t.id);
    expect(o.store.eventsAfter(t.id, 0).at(-1)).toMatchObject({
      outcome: "error",
      message: "fake failure",
    });
    expect(o.store.getThread(t.id)?.status).toBe("idle");
  });

  it("recovers threads left running by a crash", async () => {
    const o = setup();
    const t = await newThread(o);
    o.store.updateThread(t.id, { status: "running" });
    o.orch.recover();
    expect(o.store.getThread(t.id)?.status).toBe("idle");
    expect(o.store.eventsAfter(t.id, 0).at(-1)).toMatchObject({ outcome: "interrupted" });
  });

  it("rejects missing folders and dedupes projects", async () => {
    const o = setup();
    await expect(
      o.orch.handle({ type: "project.add", path: "/definitely/not/here" }),
    ).rejects.toThrow(/not found/);
    // Relative names resolve from $HOME, not the server cwd.
    await expect(o.orch.handle({ type: "project.add", path: "cursor" })).rejects.toThrow(
      /full path/,
    );
    const a = await o.orch.handle({ type: "project.add", path: o.dir });
    const b = await o.orch.handle({ type: "project.add", path: `${o.dir}/` });
    expect(a).toEqual(b);
  });

  it("renames a project", async () => {
    const o = setup();
    const project = (await o.orch.handle({ type: "project.add", path: o.dir })) as {
      id: string;
      name: string;
    };
    const renamed = (await o.orch.handle({
      type: "project.rename",
      projectId: project.id,
      name: "  New Name  ",
    })) as { id: string; name: string };
    expect(renamed).toMatchObject({ id: project.id, name: "New Name" });
    expect(o.store.getProject(project.id)?.name).toBe("New Name");
  });

  it("creates a missing folder when create is set", async () => {
    const o = setup();
    const path = join(o.dir, "brand-new");
    const project = (await o.orch.handle({
      type: "project.add",
      path,
      create: true,
    })) as { id: string; path: string };
    expect(project.path).toBe(realpathSync(path));
    expect(statSync(path).isDirectory()).toBe(true);
  });

  it("accumulates token and cost usage on the thread", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "hi" });
    await waitIdle(o.orch, t.id);
    const after = o.store.getThread(t.id)!;
    expect(after.tokens).toBeGreaterThan(0);
    expect(after.costUsd).toBeGreaterThan(0);
  });

  it.skipIf(process.getuid?.() === 0)(
    "flags folders it can't read, so the UI can guide the user",
    async () => {
      const o = setup();
      const locked = join(o.dir, "locked");
      mkdirSync(locked);
      chmodSync(locked, 0o000);
      try {
        await expect(o.orch.handle({ type: "project.add", path: locked })).rejects.toMatchObject({
          code: "folder-access",
        });
      } finally {
        chmodSync(locked, 0o755);
      }
    },
  );

  it("reports whether Git works", async () => {
    const o = setup();
    const [git] = (await o.orch.handle({ type: "system.check" })) as {
      id: string;
      ok: boolean;
    }[];
    expect(git).toMatchObject({ id: "git", ok: true });
  });
});

describe("origin check", () => {
  it("allows local pages only", () => {
    expect(isAllowedOrigin(undefined)).toBe(true);
    expect(isAllowedOrigin("http://localhost:5173")).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:4580")).toBe(true);
    expect(isAllowedOrigin("https://evil.example")).toBe(false);
  });
});

describe("turn completion ordering", () => {
  it("thread is idle by the time turn.completed is broadcast", async () => {
    const o = setup();
    const t = await newThread(o);
    let runningAtCompletion: boolean | undefined;
    const orch = new Orchestrator(o.store, registry(), (m) => {
      if (m.type === "event" && m.event.type === "turn.completed")
        runningAtCompletion = orch.isRunning(t.id);
    });
    await orch.handle({ type: "turn.send", threadId: t.id, text: "hi" });
    await waitIdle(orch, t.id);
    expect(runningAtCompletion).toBe(false);
  });
});

describe("providers", () => {
  it("creates threads for a supported provider with a model, defaulting to Claude", async () => {
    const o = setup();
    const def = await newThread(o);
    expect(def).toMatchObject({ provider: "claude", model: null });
    const t = await newThread(o, { provider: "codex", model: "gpt-x" });
    expect(t).toMatchObject({ provider: "codex", model: "gpt-x" });
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "hi" });
    await waitIdle(o.orch, t.id);
    expect(o.store.eventsAfter(t.id, 0).find((e) => e.type === "session.init")).toMatchObject({
      model: "gpt-x",
    });
  });

  it("switches the agent only before the first message, and resets the model", async () => {
    const o = setup();
    const t = await newThread(o, { model: "fake-large" });
    const switched = await o.orch.handle({
      type: "thread.setProvider",
      threadId: t.id,
      provider: "codex",
    });
    expect(switched).toMatchObject({ provider: "codex", model: null });
    await expect(
      o.orch.handle({ type: "thread.setProvider", threadId: t.id, provider: "gemini" }),
    ).rejects.toThrow(/isn't supported/);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "hi" });
    await waitIdle(o.orch, t.id);
    await expect(
      o.orch.handle({ type: "thread.setProvider", threadId: t.id, provider: "claude" }),
    ).rejects.toThrow(/after the conversation started/);
    // Same provider is a no-op, even after messages.
    await expect(
      o.orch.handle({ type: "thread.setProvider", threadId: t.id, provider: "codex" }),
    ).resolves.toMatchObject({ provider: "codex" });
  });

  it("includes suggested models in provider status", async () => {
    const o = setup();
    const list = (await o.orch.handle({ type: "providers.list" })) as {
      models: { id: string }[];
    }[];
    expect(list[0]?.models.map((m) => m.id)).toEqual(["fake-large", "fake-small"]);
  });

  it("rejects providers Rig can't run", async () => {
    const o = setup();
    await expect(newThread(o, { provider: "gemini" })).rejects.toThrow(/isn't supported/);
  });

  it("changes the model only while idle, and treats blank as default", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "slow" });
    await expect(
      o.orch.handle({ type: "thread.setModel", threadId: t.id, model: "m2" }),
    ).rejects.toThrow(/Wait for the current turn/);
    await o.orch.handle({ type: "turn.interrupt", threadId: t.id });
    await waitIdle(o.orch, t.id);
    expect(
      await o.orch.handle({ type: "thread.setModel", threadId: t.id, model: "m2" }),
    ).toMatchObject({ model: "m2" });
    expect(
      await o.orch.handle({ type: "thread.setModel", threadId: t.id, model: "  " }),
    ).toMatchObject({ model: null });
  });

  it("lists provider status and broadcasts refreshes", async () => {
    const o = setup();
    const list = (await o.orch.handle({ type: "providers.list" })) as { id: string }[];
    expect(list.map((p) => p.id)).toEqual(["claude", "codex"]);
    await o.orch.handle({ type: "providers.list", refresh: true });
    expect(o.sent.filter((m) => m.type === "providers")).toHaveLength(2);
  });
});

describe("approvals with agent-provided options", () => {
  it("records the picked option and passes it to the agent", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "choose" });
    const req = await pendingApproval(o, t.id);
    expect(req).toMatchObject({ kind: "command", title: "Run ls" });
    expect(req.options?.map((x) => x.id)).toEqual(["once", "always", "no"]);
    await o.orch.handle({
      type: "approval.respond",
      threadId: t.id,
      approvalId: req.approvalId,
      decision: "allow",
      optionId: "always",
    });
    await waitIdle(o.orch, t.id);
    const events = o.store.eventsAfter(t.id, 0);
    expect(events.find((e) => e.type === "approval.resolved")).toMatchObject({
      decision: "allow",
      optionId: "always",
    });
    expect(events.find((e) => e.type === "assistant.text")).toMatchObject({
      text: "picked always",
    });
  });

  it("rejects unknown options and decisions that don't match the option", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "choose" });
    const req = await pendingApproval(o, t.id);
    const respond = (decision: "allow" | "deny", optionId?: string) =>
      o.orch.handle({
        type: "approval.respond",
        threadId: t.id,
        approvalId: req.approvalId,
        decision,
        optionId,
      });
    await expect(respond("allow", "bogus")).rejects.toThrow(/isn't one of the options/);
    await expect(respond("allow", "no")).rejects.toThrow(/isn't one of the options/);
    // No optionId: first option of that kind.
    await respond("deny");
    await expect(respond("deny")).rejects.toThrow(/no longer pending/);
    await waitIdle(o.orch, t.id);
    expect(o.store.eventsAfter(t.id, 0).find((e) => e.type === "assistant.text")).toMatchObject({
      text: "picked no",
    });
  });

  it("auto mode picks the first allow option without asking", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "thread.setMode", threadId: t.id, mode: "auto" });
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "choose" });
    await waitIdle(o.orch, t.id);
    const events = o.store.eventsAfter(t.id, 0);
    expect(types(events)).not.toContain("approval.requested");
    expect(events.find((e) => e.type === "assistant.text")).toMatchObject({ text: "picked once" });
  });

  it("stopping a turn denies the pending approval", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "choose" });
    await pendingApproval(o, t.id);
    await o.orch.handle({ type: "turn.interrupt", threadId: t.id });
    await waitIdle(o.orch, t.id);
    const events = o.store.eventsAfter(t.id, 0);
    expect(events.find((e) => e.type === "approval.resolved")).toMatchObject({
      decision: "deny",
      optionId: "no",
    });
    expect(events.at(-1)).toMatchObject({ type: "turn.completed", outcome: "interrupted" });
  });
});

describe("limits", () => {
  it("stops a turn when the agent goes silent", async () => {
    const o = setup({ idleTimeoutMs: 40 });
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "slow" });
    await waitIdle(o.orch, t.id);
    expect(o.store.eventsAfter(t.id, 0).at(-1)).toMatchObject({
      type: "turn.completed",
      outcome: "error",
      message: expect.stringMatching(/stopped responding/),
    });
  });

  it("stops sooner when the agent never produces any output", async () => {
    const o = setup({ firstOutputTimeoutMs: 40, idleTimeoutMs: 60_000 });
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "mute" });
    await waitIdle(o.orch, t.id);
    expect(o.store.eventsAfter(t.id, 0).at(-1)).toMatchObject({
      type: "turn.completed",
      outcome: "error",
      message: expect.stringMatching(/never responded/),
    });
  });

  it("does not time out while waiting on the user", async () => {
    const o = setup({ idleTimeoutMs: 30 });
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "use a tool" });
    const req = await pendingApproval(o, t.id);
    await new Promise((r) => setTimeout(r, 120));
    expect(o.orch.isRunning(t.id)).toBe(true);
    await o.orch.handle({
      type: "approval.respond",
      threadId: t.id,
      approvalId: req.approvalId,
      decision: "allow",
    });
    await waitIdle(o.orch, t.id);
    expect(o.store.eventsAfter(t.id, 0).at(-1)).toMatchObject({ outcome: "success" });
  });

  it("caps how many turns run at once", async () => {
    const o = setup({ maxRunning: 1 });
    const a = await newThread(o);
    const b = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: a.id, text: "slow" });
    await expect(o.orch.handle({ type: "turn.send", threadId: b.id, text: "hi" })).rejects.toThrow(
      /already running/,
    );
    await o.orch.shutdown();
  });
});

describe("database migration", () => {
  it("upgrades a Rig 0.1 database without losing threads", () => {
    const dir = mkdtempSync(join(tmpdir(), "rig-mig-"));
    const file = join(dir, "old.db");
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
      CREATE TABLE threads (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL, provider TEXT NOT NULL, session_id TEXT, mode TEXT NOT NULL DEFAULT 'ask',
        status TEXT NOT NULL DEFAULT 'idle', last_seq INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(thread_id, seq));
      INSERT INTO projects VALUES ('p1', 'app', '/tmp/app', 1);
      INSERT INTO threads VALUES ('t1', 'p1', 'Old thread', 'claude', 'sess-1', 'ask', 'idle', 0, 1, 1);
      PRAGMA user_version = 1;
    `);
    old.close();
    const store = new Store(file);
    expect(store.getThread("t1")).toMatchObject({
      title: "Old thread",
      provider: "claude",
      model: null,
      worktree: null,
      archivedAt: null,
      sessionId: "sess-1",
    });
    store.close();
  });
});

describe("rename, archive, search", () => {
  it("renames without reordering, and rejects blank or overlong titles at the protocol level", async () => {
    const o = setup();
    const t = await newThread(o);
    const r = (await o.orch.handle({
      type: "thread.rename",
      threadId: t.id,
      title: "  Better name  ",
    })) as Thread;
    expect(r).toMatchObject({ title: "Better name", updatedAt: t.updatedAt });
    const { Command } = await import("@rigcode/contracts");
    expect(Command.safeParse({ type: "thread.rename", threadId: t.id, title: "   " }).success).toBe(
      false,
    );
    expect(
      Command.safeParse({ type: "thread.rename", threadId: t.id, title: "x".repeat(201) }).success,
    ).toBe(false);
    // A renamed thread keeps its title when the first message arrives.
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "hello" });
    await waitIdle(o.orch, t.id);
    expect(o.store.getThread(t.id)?.title).toBe("Better name");
  });

  it("archives idle threads only; sending a message unarchives", async () => {
    const o = setup();
    const t = await newThread(o);
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "slow" });
    await expect(
      o.orch.handle({ type: "thread.setArchived", threadId: t.id, archived: true }),
    ).rejects.toThrow(/Stop the agent/);
    await o.orch.handle({ type: "turn.interrupt", threadId: t.id });
    await waitIdle(o.orch, t.id);
    const a = (await o.orch.handle({
      type: "thread.setArchived",
      threadId: t.id,
      archived: true,
    })) as Thread;
    expect(a.archivedAt).toBeGreaterThan(0);
    expect(o.sent.at(-1)).toMatchObject({ type: "thread.upserted", thread: { id: t.id } });
    await o.orch.handle({ type: "turn.send", threadId: t.id, text: "hello again" });
    expect(o.store.getThread(t.id)?.archivedAt).toBeNull();
    await waitIdle(o.orch, t.id);
  });

  it("finds threads by message text, one hit per thread, with literal % and _", async () => {
    const o = setup();
    const a = await newThread(o);
    const b = await newThread(o);
    await o.orch.handle({
      type: "turn.send",
      threadId: a.id,
      text: "fix the LOGIN bug in auth.ts",
    });
    await waitIdle(o.orch, a.id);
    await o.orch.handle({ type: "turn.send", threadId: b.id, text: "100% done with my_var" });
    await waitIdle(o.orch, b.id);
    const hits = (q: string) =>
      o.orch.handle({ type: "thread.search", query: q }) as Promise<
        { threadId: string; snippet: string }[]
      >;
    expect(await hits("login")).toEqual([
      expect.objectContaining({ threadId: a.id, snippet: expect.stringMatching(/LOGIN bug/) }),
    ]);
    expect((await hits("100%")).map((h) => h.threadId)).toEqual([b.id]);
    expect(await hits("%")).toHaveLength(1);
    expect((await hits("y_v")).map((h) => h.threadId)).toEqual([b.id]);
    expect(await hits("_x_")).toEqual([]);
  });

  it("snippets center on the match and mark cut text", async () => {
    const { snippet } = await import("../src/store.js");
    const long = `${"a ".repeat(100)}NEEDLE${" b".repeat(100)}`;
    const s = snippet(long, "needle");
    expect(s).toMatch(/^….*NEEDLE.*…$/);
    expect(s.length).toBeLessThanOrEqual(92);
    expect(snippet("short\n text", "text")).toBe("short text");
  });
});
