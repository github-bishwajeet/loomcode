/**
 * Shared contract: every provider adapter must pass these, driven through the orchestrator.
 * Each adapter maps the scenarios to the prompt keywords its fake agent understands.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ProviderId, ThreadEvent } from "@rigcode/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { Orchestrator } from "../src/orchestrator.js";
import { createAcpProvider, opencodeSpec } from "../src/providers/acp.js";
import { createCodexProvider } from "../src/providers/codex.js";
import { createCursorProvider } from "../src/providers/cursor.js";
import { fakeProvider } from "../src/providers/fake.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import type { ProviderAdapter } from "../src/providers/types.js";
import { Store } from "../src/store.js";

type Scenario = { reply: string; approval: string; slow: string; fail: string };
type Case = {
  name: string;
  id: ProviderId;
  make: () => ProviderAdapter;
  prompts: Scenario;
  /** false for agents that can't ask per action (Cursor): approval scenarios are skipped. */
  approvals?: boolean;
};

const fixture = (f: string) => fileURLToPath(new URL(`./fixtures/${f}`, import.meta.url));

const CASES: Case[] = [
  {
    name: "fake (in-process)",
    id: "claude",
    make: () => fakeProvider,
    prompts: { reply: "hello", approval: "tool", slow: "slow", fail: "fail" },
  },
  {
    name: "codex (fake app-server)",
    id: "codex",
    make: () =>
      createCodexProvider({
        command: () => process.execPath,
        args: [fixture("fake-codex.mjs")],
        log: () => {},
      }),
    prompts: { reply: "hello", approval: "cmd", slow: "slow", fail: "fail" },
  },
  {
    name: "acp (fake agent)",
    id: "opencode",
    make: () =>
      createAcpProvider(opencodeSpec, {
        command: () => process.execPath,
        args: [fixture("fake-acp.mjs")],
        log: () => {},
      }),
    prompts: { reply: "hello", approval: "tool", slow: "slow", fail: "fail" },
  },
  {
    name: "cursor (fake CLI)",
    id: "cursor",
    make: () =>
      createCursorProvider({
        command: () => process.execPath,
        args: [fixture("fake-cursor.mjs")],
        log: () => {},
      }),
    prompts: { reply: "hello", approval: "", slow: "slow", fail: "fail" },
    approvals: false,
  },
];

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((f) => f()));
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond: () => boolean, ms = 5000) => {
  for (let t = 0; t < ms && !cond(); t += 10) await sleep(10);
  if (!cond()) throw new Error("timed out waiting");
};

describe.each(CASES)("provider contract: $name", ({ id, make, prompts, approvals = true }) => {
  function setup() {
    const dir = mkdtempSync(join(tmpdir(), "rig-contract-"));
    const store = new Store(join(dir, "t.db"));
    const orch = new Orchestrator(store, new ProviderRegistry({ [id]: make() }, []), () => {});
    cleanups.push(() => orch.shutdown());
    const ready = (async () => {
      const p = (await orch.handle({ type: "project.add", path: dir })) as { id: string };
      const t = (
        (await orch.handle({ type: "thread.create", projectId: p.id, provider: id })) as {
          id: string;
        }
      ).id;
      // New threads default to auto; approval contract cases need ask.
      await orch.handle({ type: "thread.setMode", threadId: t, mode: "ask" });
      return t;
    })();
    const evs = (t: string) => store.eventsAfter(t, 0);
    const send = async (t: string, text: string) => {
      await orch.handle({ type: "turn.send", threadId: t, text });
    };
    const idle = (t: string) => waitFor(() => !orch.isRunning(t));
    return { store, orch, ready, evs, send, idle };
  }
  const pendingApproval = (evs: ThreadEvent[]) =>
    evs.find(
      (e) =>
        e.type === "approval.requested" &&
        !evs.some((r) => r.type === "approval.resolved" && r.approvalId === e.approvalId),
    ) as Extract<ThreadEvent, { type: "approval.requested" }> | undefined;

  it("persists contiguous seqs, one session.init, and ends with turn.completed", async () => {
    const c = setup();
    const t = await c.ready;
    await c.send(t, prompts.reply);
    await c.idle(t);
    const evs = c.evs(t);
    expect(evs.map((e) => e.seq)).toEqual(evs.map((_, i) => i + 1));
    expect(evs.filter((e) => e.type === "session.init")).toHaveLength(1);
    expect(evs.some((e) => e.type === "assistant.text")).toBe(true);
    expect(evs.at(-1)).toMatchObject({ type: "turn.completed", outcome: "success" });
    expect(c.store.getThread(t)).toMatchObject({ status: "idle" });
    expect(c.store.getThread(t)?.sessionId).toBeTruthy();
  });

  it("accepts an immediate follow-up message after completion", async () => {
    const c = setup();
    const t = await c.ready;
    await c.send(t, prompts.reply);
    await c.idle(t);
    await c.send(t, prompts.reply);
    await c.idle(t);
    expect(c.evs(t).filter((e) => e.type === "turn.completed")).toHaveLength(2);
  });

  it.skipIf(!approvals)(
    "allow: approval is resolved once and the tool result follows",
    async () => {
      const c = setup();
      const t = await c.ready;
      await c.send(t, prompts.approval);
      await waitFor(() => !!pendingApproval(c.evs(t)));
      const req = pendingApproval(c.evs(t));
      const allow = req?.options?.find((o) => o.kind === "allow");
      await c.orch.handle({
        type: "approval.respond",
        threadId: t,
        approvalId: req?.approvalId ?? "",
        decision: "allow",
        optionId: allow?.id,
      });
      await c.idle(t);
      const evs = c.evs(t);
      expect(evs.filter((e) => e.type === "approval.resolved")).toHaveLength(1);
      expect(evs.find((e) => e.type === "tool.result")).toMatchObject({ isError: false });
      expect(evs.at(-1)).toMatchObject({ outcome: "success" });
    },
  );

  it.skipIf(!approvals)(
    "deny: the tool result is an error and the turn still completes",
    async () => {
      const c = setup();
      const t = await c.ready;
      await c.send(t, prompts.approval);
      await waitFor(() => !!pendingApproval(c.evs(t)));
      const req = pendingApproval(c.evs(t));
      await c.orch.handle({
        type: "approval.respond",
        threadId: t,
        approvalId: req?.approvalId ?? "",
        decision: "deny",
      });
      await c.idle(t);
      expect(c.evs(t).find((e) => e.type === "tool.result")).toMatchObject({ isError: true });
      expect(c.evs(t).at(-1)).toMatchObject({ type: "turn.completed" });
    },
  );

  it.skipIf(!approvals)(
    "stop while waiting on approval: denied, interrupted, thread reusable",
    async () => {
      const c = setup();
      const t = await c.ready;
      await c.send(t, prompts.approval);
      await waitFor(() => !!pendingApproval(c.evs(t)));
      await c.orch.handle({ type: "turn.interrupt", threadId: t });
      await c.idle(t);
      const evs = c.evs(t);
      expect(evs.find((e) => e.type === "approval.resolved")).toMatchObject({ decision: "deny" });
      expect(evs.at(-1)).toMatchObject({ outcome: "interrupted" });
      await c.send(t, prompts.reply);
      await c.idle(t);
      expect(c.evs(t).at(-1)).toMatchObject({ outcome: "success" });
    },
  );

  it("stop while working: interrupted", async () => {
    const c = setup();
    const t = await c.ready;
    await c.send(t, prompts.slow);
    await waitFor(() => c.evs(t).some((e) => e.type === "session.init"));
    await sleep(20);
    await c.orch.handle({ type: "turn.interrupt", threadId: t });
    await c.idle(t);
    expect(c.evs(t).at(-1)).toMatchObject({ outcome: "interrupted" });
  });

  it("agent failure: error outcome with a message, thread idle", async () => {
    const c = setup();
    const t = await c.ready;
    await c.send(t, prompts.fail);
    await c.idle(t);
    const done = c.evs(t).at(-1);
    expect(done).toMatchObject({ type: "turn.completed", outcome: "error" });
    expect((done as { message?: string }).message).toBeTruthy();
    expect(c.store.getThread(t)?.status).toBe("idle");
  });

  it("deleting a running thread stops it cleanly", async () => {
    const c = setup();
    const t = await c.ready;
    await c.send(t, prompts.slow);
    await waitFor(() => c.evs(t).some((e) => e.type === "session.init"));
    await c.orch.handle({ type: "thread.delete", threadId: t });
    expect(c.orch.isRunning(t)).toBe(false);
    expect(c.store.getThread(t)).toBeUndefined();
  });
});
