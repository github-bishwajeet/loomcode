import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerMessage, ThreadEvent } from "@loomcode/contracts";
import { describe, expect, it } from "vitest";
import { isAllowedOrigin } from "../src/http.js";
import { Orchestrator } from "../src/orchestrator.js";
import { fakeProvider } from "../src/providers/fake.js";
import { Store } from "../src/store.js";

function setup(file?: string) {
  const dir = mkdtempSync(join(tmpdir(), "loom-test-"));
  const store = new Store(file ?? join(dir, "t.db"));
  const sent: ServerMessage[] = [];
  const orch = new Orchestrator(store, fakeProvider, (m) => sent.push(m));
  return { dir, store, sent, orch };
}

const waitIdle = async (orch: Orchestrator, id: string) => {
  for (let i = 0; i < 200 && orch.isRunning(id); i++) await new Promise((r) => setTimeout(r, 5));
};
const types = (events: ThreadEvent[]) => events.map((e) => e.type);

async function newThread(o: ReturnType<typeof setup>) {
  const project = (await o.orch.handle({ type: "project.add", path: o.dir })) as { id: string };
  return (await o.orch.handle({ type: "thread.create", projectId: project.id })) as { id: string };
}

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
    const a = await o.orch.handle({ type: "project.add", path: o.dir });
    const b = await o.orch.handle({ type: "project.add", path: `${o.dir}/` });
    expect(a).toEqual(b);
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
    const orch = new Orchestrator(o.store, fakeProvider, (m) => {
      if (m.type === "event" && m.event.type === "turn.completed")
        runningAtCompletion = orch.isRunning(t.id);
    });
    await orch.handle({ type: "turn.send", threadId: t.id, text: "hi" });
    await waitIdle(orch, t.id);
    expect(runningAtCompletion).toBe(false);
  });
});
