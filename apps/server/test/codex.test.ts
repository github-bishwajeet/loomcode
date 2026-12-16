import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ServerMessage, ThreadEvent } from "@rigcode/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { Orchestrator } from "../src/orchestrator.js";
import { createCodexProvider, newCodexTurnState, translateCodex } from "../src/providers/codex.js";
import { fakeProvider } from "../src/providers/fake.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import type { ProviderAdapter } from "../src/providers/types.js";
import { Store } from "../src/store.js";

const FAKE_CODEX = fileURLToPath(new URL("./fixtures/fake-codex.mjs", import.meta.url));
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((f) => f()));
  delete process.env.FAKE_CODEX_SIGNED_OUT;
});

function setup() {
  const logs: string[] = [];
  const codex = createCodexProvider({
    command: () => process.execPath,
    args: [FAKE_CODEX],
    log: (m) => logs.push(m),
  });
  const dir = mkdtempSync(join(tmpdir(), "rig-codex-"));
  const store = new Store(join(dir, "t.db"));
  const sent: ServerMessage[] = [];
  const registry = new ProviderRegistry({ claude: fakeProvider, codex }, []);
  const orch = new Orchestrator(store, registry, (m) => sent.push(m));
  cleanups.push(() => orch.shutdown());
  return { dir, store, sent, orch, codex, logs };
}
type Ctx = ReturnType<typeof setup>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond: () => boolean, ms = 5000) => {
  for (let t = 0; t < ms && !cond(); t += 10) await sleep(10);
  if (!cond()) throw new Error("timed out waiting");
};

async function thread(o: Ctx, mode: "ask" | "auto" = "ask") {
  const project = (await o.orch.handle({ type: "project.add", path: o.dir })) as { id: string };
  const t = (await o.orch.handle({
    type: "thread.create",
    projectId: project.id,
    provider: "codex",
  })) as {
    id: string;
  };
  // createThread defaults to auto; set the requested mode explicitly.
  await o.orch.handle({ type: "thread.setMode", threadId: t.id, mode });
  return t.id;
}

const events = (o: Ctx, id: string) => o.store.eventsAfter(id, 0);
async function turn(o: Ctx, id: string, text: string) {
  const before = events(o, id).length;
  await o.orch.handle({ type: "turn.send", threadId: id, text });
  await waitFor(() => !o.orch.isRunning(id));
  return events(o, id).slice(before);
}
async function approval(o: Ctx, id: string) {
  let req: ThreadEvent | undefined;
  await waitFor(() => {
    req = events(o, id).findLast((e) => e.type === "approval.requested");
    return (
      !!req &&
      !events(o, id).some(
        (e) =>
          e.type === "approval.resolved" &&
          e.approvalId === (req as { approvalId: string }).approvalId,
      )
    );
  });
  return req as Extract<ThreadEvent, { type: "approval.requested" }>;
}
const respond = (
  o: Ctx,
  threadId: string,
  approvalId: string,
  decision: "allow" | "deny",
  optionId: string,
) => o.orch.handle({ type: "approval.respond", threadId, approvalId, decision, optionId });
const last = (evs: ThreadEvent[]) => evs.at(-1) as Extract<ThreadEvent, { type: "turn.completed" }>;

describe("Codex adapter (fake app-server)", () => {
  it("streams a reply and records session, reasoning, and text in order", async () => {
    const o = setup();
    const id = await thread(o);
    const evs = await turn(o, id, "hello");
    expect(evs.map((e) => e.type)).toEqual([
      "user.message",
      "turn.started",
      "session.init",
      "reasoning.text",
      "assistant.text",
      "turn.completed",
    ]);
    expect(evs[2]).toMatchObject({ model: "gpt-a" });
    expect(evs[4]).toMatchObject({ text: "Codex says: hello" });
    expect(last(evs)).toMatchObject({ outcome: "success", durationMs: 12 });
    expect(o.sent.filter((m) => m.type === "delta").length).toBeGreaterThan(1);
  });

  it("resumes the same Codex thread on the next message", async () => {
    const o = setup();
    const id = await thread(o);
    await turn(o, id, "one");
    const session = o.store.getThread(id)?.sessionId;
    const evs = await turn(o, id, "two");
    expect(evs.map((e) => e.type)).not.toContain("session.init");
    expect(o.store.getThread(id)?.sessionId).toBe(session);
  });

  it("asks before a command and passes 'allow for session' back to Codex", async () => {
    const o = setup();
    const id = await thread(o);
    void o.orch.handle({ type: "turn.send", threadId: id, text: "cmd" });
    const req = await approval(o, id);
    expect(req).toMatchObject({ kind: "command", title: "Run ls -la", toolName: "Bash" });
    expect(req.options?.map((x) => x.id)).toEqual(["accept", "acceptForSession", "decline"]);
    await respond(o, id, req.approvalId, "allow", "acceptForSession");
    await waitFor(() => !o.orch.isRunning(id));
    const evs = events(o, id);
    const call = evs.find((e) => e.type === "tool.call");
    expect(call).toMatchObject({ name: "Bash", input: { command: "ls -la" } });
    expect(evs.find((e) => e.type === "tool.result")).toMatchObject({
      isError: false,
      content: "a.txt\nb.txt\n",
    });
    expect(o.sent.some((m) => m.type === "delta" && m.text === "decision=acceptForSession")).toBe(
      true,
    );
  });

  it("records a denied command as an error result", async () => {
    const o = setup();
    const id = await thread(o);
    void o.orch.handle({ type: "turn.send", threadId: id, text: "cmd" });
    const req = await approval(o, id);
    await respond(o, id, req.approvalId, "deny", "decline");
    await waitFor(() => !o.orch.isRunning(id));
    expect(events(o, id).find((e) => e.type === "tool.result")).toMatchObject({
      isError: true,
      content: "The user denied this command.",
    });
  });

  it("shows the patch when asking to edit files", async () => {
    const o = setup();
    const id = await thread(o);
    void o.orch.handle({ type: "turn.send", threadId: id, text: "patch" });
    const req = await approval(o, id);
    expect(req).toMatchObject({ kind: "file", title: "Edit a.txt", toolName: "Patch" });
    expect((req.input as { changes: unknown[] }).changes).toHaveLength(1);
    await respond(o, id, req.approvalId, "allow", "accept");
    await waitFor(() => !o.orch.isRunning(id));
    expect(events(o, id).find((e) => e.type === "tool.result")).toMatchObject({
      isError: false,
      content: "Applied.",
    });
  });

  it("denies extra permissions by granting nothing", async () => {
    const o = setup();
    const id = await thread(o);
    void o.orch.handle({ type: "turn.send", threadId: id, text: "perm" });
    const req = await approval(o, id);
    expect(req).toMatchObject({ kind: "permission", title: "Needs network" });
    await respond(o, id, req.approvalId, "deny", "deny");
    await waitFor(() => !o.orch.isRunning(id));
    expect(
      o.sent.some((m) => m.type === "delta" && m.text === 'perm={"permissions":{},"scope":"turn"}'),
    ).toBe(true);
  });

  it("declines questions and MCP forms it can't show, with a notice, and keeps going", async () => {
    const o = setup();
    const id = await thread(o);
    const evs = await turn(o, id, "ask elicit");
    expect(evs.filter((e) => e.type === "notice")).toHaveLength(2);
    expect(last(evs)).toMatchObject({ outcome: "success" });
    expect(o.sent.some((m) => m.type === "delta" && m.text === "elicit=decline")).toBe(true);
  });

  it("auto mode answers approvals without asking", async () => {
    const o = setup();
    const id = await thread(o, "auto");
    const evs = await turn(o, id, "cmd");
    expect(evs.map((e) => e.type)).not.toContain("approval.requested");
    expect(o.sent.some((m) => m.type === "delta" && m.text === "decision=accept")).toBe(true);
  });

  it("explains auth failures", async () => {
    const o = setup();
    const id = await thread(o);
    const evs = await turn(o, id, "fail");
    expect(last(evs)).toMatchObject({
      outcome: "error",
      message: expect.stringMatching(/not signed in.*codex login/s),
    });
  });

  it("stops a running turn", async () => {
    const o = setup();
    const id = await thread(o);
    void o.orch.handle({ type: "turn.send", threadId: id, text: "slow" });
    await waitFor(() => events(o, id).some((e) => e.type === "session.init"));
    await sleep(30);
    await o.orch.handle({ type: "turn.interrupt", threadId: id });
    await waitFor(() => !o.orch.isRunning(id));
    expect(last(events(o, id))).toMatchObject({ outcome: "interrupted" });
    // The thread is usable again right away.
    expect(last(await turn(o, id, "after"))).toMatchObject({ outcome: "success" });
  });

  it("recovers from an app-server crash: error, restart, and a new session with a notice", async () => {
    const o = setup();
    const id = await thread(o);
    await turn(o, id, "first");
    const evs = await turn(o, id, "crash");
    expect(last(evs)).toMatchObject({
      outcome: "error",
      message: expect.stringMatching(/stopped unexpectedly \(exit code 101\)[\s\S]*panicked/),
    });
    const next = await turn(o, id, "again");
    expect(next.find((e) => e.type === "notice")).toMatchObject({
      level: "warning",
      text: expect.stringMatching(/couldn't be resumed/),
    });
    expect(next.map((e) => e.type)).toContain("session.init");
    expect(last(next)).toMatchObject({ outcome: "success" });
  });

  it("skips unknown item types, logging each type once", async () => {
    const o = setup();
    const id = await thread(o);
    const evs = await turn(o, id, "unknown");
    expect(last(evs)).toMatchObject({ outcome: "success" });
    expect(o.logs.filter((l) => l.includes("hologram"))).toHaveLength(1);
  });

  it("detects sign-in and lists visible models", async () => {
    const o = setup();
    expect(await o.codex.detect()).toMatchObject({ ok: true, signedIn: true });
    expect(await o.codex.listModels?.()).toEqual([{ id: "gpt-a", label: "GPT A" }]);
  });

  it("reports signed-out Codex before starting a turn", async () => {
    process.env.FAKE_CODEX_SIGNED_OUT = "1";
    const codex: ProviderAdapter = createCodexProvider({
      command: () => process.execPath,
      args: [FAKE_CODEX],
      log: () => {},
    });
    cleanups.push(async () => codex.shutdown?.());
    expect(await codex.detect()).toMatchObject({ ok: false, signedIn: false, fix: "codex login" });
  });

  it("fails clearly when Codex isn't installed", async () => {
    const codex = createCodexProvider({ command: () => null, log: () => {} });
    const gen = codex.runTurn({
      cwd: "/tmp",
      prompt: "hi",
      images: [],
      sessionId: null,
      model: null,
      mode: "ask",
      signal: new AbortController().signal,
      requestApproval: async () => ({ decision: "deny", optionId: "decline" }),
    });
    await expect(gen[Symbol.asyncIterator]().next()).rejects.toThrow(/not installed/);
  });
});

describe("translateCodex", () => {
  it("ignores retryable errors but keeps the final one for a failed turn without details", () => {
    const s = newCodexTurnState();
    translateCodex("error", { willRetry: true, error: { message: "Reconnecting" } }, s);
    expect(s.lastError).toBeNull();
    translateCodex("error", { willRetry: false, error: { message: "quota exceeded" } }, s);
    const r = translateCodex("turn/completed", { turn: { status: "failed", error: null } }, s);
    expect(r.completed).toMatchObject({ outcome: "error", message: "quota exceeded" });
  });

  it("maps command results, including non-zero exit codes and empty output", () => {
    const s = newCodexTurnState();
    const r = translateCodex(
      "item/completed",
      {
        item: {
          type: "commandExecution",
          id: "c",
          status: "completed",
          exitCode: 2,
          aggregatedOutput: "",
        },
      },
      s,
    );
    expect(r.outputs[0]).toMatchObject({
      kind: "event",
      body: { isError: true, content: "(exit code 2)" },
    });
  });

  it("drops empty messages and survives junk params", () => {
    const s = newCodexTurnState();
    expect(
      translateCodex("item/completed", { item: { type: "agentMessage", text: "  " } }, s).outputs,
    ).toEqual([]);
    expect(translateCodex("item/completed", null, s).outputs).toEqual([]);
    expect(translateCodex("item/started", "garbage", s).outputs).toEqual([]);
    expect(translateCodex("made/up", {}, s).outputs).toEqual([]);
  });
});
