import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerMessage, Thread, ThreadEvent } from "@rigcode/contracts";
import { describe, expect, it } from "vitest";
import { Orchestrator } from "../src/orchestrator.js";
import { fakeProvider } from "../src/providers/fake.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { DEFAULT_TITLE, Store } from "../src/store.js";
import { buildHandoffSeed, toSubagentDescriptor } from "../src/wave-agents.js";

const registry = () =>
  new ProviderRegistry({ claude: fakeProvider, codex: { ...fakeProvider, name: "Codex" } }, []);

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "rig-handoff-"));
  const store = new Store(join(dir, "t.db"));
  const sent: ServerMessage[] = [];
  const orch = new Orchestrator(store, registry(), (m) => sent.push(m));
  return { dir, store, sent, orch };
}

async function newThread(o: ReturnType<typeof setup>, extra: Record<string, unknown> = {}) {
  const project = (await o.orch.handle({ type: "project.add", path: o.dir })) as { id: string };
  return (await o.orch.handle({
    type: "thread.create",
    projectId: project.id,
    ...extra,
  })) as Thread;
}

describe("buildHandoffSeed", () => {
  it("builds notice + optional summary message and a title", () => {
    const from = {
      id: "a",
      projectId: "p",
      title: "Fix login",
      provider: "claude" as const,
      model: null,
      worktree: null,
      archivedAt: null,
      parentThreadId: null,
      sessionId: null,
      mode: "auto" as const,
      status: "idle" as const,
      lastSeq: 3,
      costUsd: 0,
      tokens: 0,
      saveTokens: false,
      createdAt: 1,
      updatedAt: 1,
    };
    const withSummary = buildHandoffSeed({
      from,
      toProvider: "codex",
      summary: "Continue the OAuth fix\nwith the redirect URI",
    });
    expect(withSummary.notice.level).toBe("info");
    expect(withSummary.notice.text).toMatch(/Handed off from claude/);
    expect(withSummary.summaryMessage?.text).toContain("Continue the OAuth fix");
    expect(withSummary.title).toBe("Fix login");

    const bare = buildHandoffSeed({
      from: { ...from, title: DEFAULT_TITLE },
      toProvider: "codex",
    });
    expect(bare.summaryMessage).toBeUndefined();
    expect(bare.title).toBe("Handoff → codex");
  });
});

describe("thread.handoff + subagents.list", () => {
  it("creates a child thread on toProvider, seeds summary, and lists subagents", async () => {
    const o = setup();
    const source = await newThread(o, { provider: "claude" });
    await o.orch.handle({ type: "thread.rename", threadId: source.id, title: "Auth work" });

    const result = (await o.orch.handle({
      type: "thread.handoff",
      threadId: source.id,
      toProvider: "codex",
      summary: "  Pick up the redirect URI fix  ",
    })) as {
      threadId: string;
      fromThreadId: string;
      toProvider: string;
      summary: string | null;
      implemented: boolean;
    };

    expect(result).toMatchObject({
      fromThreadId: source.id,
      toProvider: "codex",
      summary: "Pick up the redirect URI fix",
      implemented: true,
    });
    expect(result.threadId).not.toBe(source.id);

    const child = o.store.getThread(result.threadId);
    expect(child).toMatchObject({
      id: result.threadId,
      projectId: source.projectId,
      provider: "codex",
      parentThreadId: source.id,
      title: "Auth work",
      mode: "auto",
    });

    const events = o.store.eventsAfter(result.threadId, 0) as ThreadEvent[];
    expect(events.map((e) => e.type)).toEqual(["notice", "user.message"]);
    expect(events[0]).toMatchObject({ type: "notice", level: "info" });
    expect(events[1]).toMatchObject({
      type: "user.message",
      text: "Pick up the redirect URI fix",
    });

    expect(
      o.sent.some((m) => m.type === "thread.upserted" && m.thread.id === result.threadId),
    ).toBe(true);
    expect(o.sent.some((m) => m.type === "event" && m.event.threadId === result.threadId)).toBe(
      true,
    );

    const listed = (await o.orch.handle({
      type: "subagents.list",
      threadId: source.id,
    })) as { implemented: true; subagents: ReturnType<typeof toSubagentDescriptor>[] };

    expect(listed.implemented).toBe(true);
    expect(listed.subagents).toHaveLength(1);
    expect(listed.subagents[0]).toEqual(toSubagentDescriptor(child as Thread));

    // Empty for a thread with no children.
    expect(await o.orch.handle({ type: "subagents.list", threadId: result.threadId })).toEqual({
      implemented: true,
      subagents: [],
    });
  });

  it("handoff without summary still creates a linked thread with a notice only", async () => {
    const o = setup();
    const source = await newThread(o, { provider: "claude" });

    const result = (await o.orch.handle({
      type: "thread.handoff",
      threadId: source.id,
      toProvider: "codex",
    })) as { threadId: string; summary: string | null; implemented: true };

    expect(result.implemented).toBe(true);
    expect(result.summary).toBeNull();
    const child = o.store.getThread(result.threadId)!;
    expect(child.parentThreadId).toBe(source.id);
    expect(child.provider).toBe("codex");
    expect(o.store.eventsAfter(result.threadId, 0).map((e) => e.type)).toEqual(["notice"]);
  });

  it("rejects unknown source thread and unusable target provider", async () => {
    const o = setup();
    const source = await newThread(o);

    await expect(
      o.orch.handle({ type: "thread.handoff", threadId: "missing", toProvider: "codex" }),
    ).rejects.toThrow(/not found/i);

    await expect(
      o.orch.handle({ type: "thread.handoff", threadId: source.id, toProvider: "gemini" }),
    ).rejects.toThrow(/isn't supported/i);

    await expect(o.orch.handle({ type: "subagents.list", threadId: "missing" })).rejects.toThrow(
      /not found/i,
    );
  });

  it("deleting the parent clears parentThreadId on children (SET NULL)", async () => {
    const o = setup();
    const source = await newThread(o);
    const result = (await o.orch.handle({
      type: "thread.handoff",
      threadId: source.id,
      toProvider: "codex",
    })) as { threadId: string };

    await o.orch.handle({ type: "thread.delete", threadId: source.id });
    const child = o.store.getThread(result.threadId);
    expect(child).toBeDefined();
    expect(child?.parentThreadId).toBeNull();
    await expect(o.orch.handle({ type: "subagents.list", threadId: source.id })).rejects.toThrow(
      /not found/i,
    );
  });
});
