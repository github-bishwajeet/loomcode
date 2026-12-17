import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { ClaudeSessions } from "../src/providers/claude.js";
import type { TurnInput } from "../src/providers/types.js";

/** A fake Claude Code: answers each message with a text delta and a result. */
function fakeClaude() {
  const started: { resume?: string; cwd: string }[] = [];
  let closed = 0;
  const start = ((params: {
    prompt: AsyncIterable<SDKUserMessage>;
    options: { resume?: string; cwd: string };
  }) => {
    started.push({ resume: params.options.resume, cwd: params.options.cwd });
    const id = params.options.resume ?? `s${started.length}`;
    let alive = true;
    async function* run(): AsyncGenerator<SDKMessage> {
      let first = true;
      for await (const m of params.prompt) {
        if (!alive) return;
        if (first)
          yield {
            type: "system",
            subtype: "init",
            session_id: id,
            model: "x",
          } as unknown as SDKMessage;
        first = false;
        const text = (m.message.content as { type: string; text?: string }[])[0]?.text ?? "";
        if (text === "hang") await new Promise(() => {});
        yield {
          type: "stream_event",
          parent_tool_use_id: null,
          event: {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: `re:${text}` },
          },
        } as unknown as SDKMessage;
        yield {
          type: "result",
          subtype: "success",
          is_error: false,
          duration_ms: 1,
        } as unknown as SDKMessage;
      }
    }
    const gen = run();
    return Object.assign(gen, {
      setPermissionMode: async () => {},
      setModel: async () => {},
      close: () => {
        alive = false;
        closed++;
      },
    });
  }) as unknown as ConstructorParameters<typeof ClaudeSessions>[0];
  return { start, started, closedCount: () => closed };
}

const turn = (
  prompt: string,
  sessionId: string | null,
  extra: Partial<TurnInput> = {},
): TurnInput => ({
  cwd: "/repo",
  prompt,
  images: [],
  sessionId,
  model: null,
  mode: "ask",
  signal: new AbortController().signal,
  requestApproval: async () => ({ decision: "allow", optionId: "allow" }),
  ...extra,
});

async function collect(it: AsyncIterable<unknown>) {
  const out: unknown[] = [];
  for await (const x of it) out.push(x);
  return out;
}

describe("Claude sessions", () => {
  it("keeps one process open across a thread's messages", async () => {
    const fake = fakeClaude();
    const pool = new ClaudeSessions(fake.start);
    const first = await collect(pool.runTurn(turn("hi", null)));
    expect(first).toContainEqual({ kind: "delta", text: "re:hi" });
    const sid = (
      first.find((o) => (o as { kind: string }).kind === "session") as { sessionId: string }
    ).sessionId;
    const second = await collect(pool.runTurn(turn("again", sid)));
    expect(second).toContainEqual({ kind: "delta", text: "re:again" });
    expect(fake.started).toHaveLength(1);
    expect(pool.size).toBe(1);
    pool.closeAll();
  });

  it("closes the process on Stop and resumes in a new one next time", async () => {
    const fake = fakeClaude();
    const pool = new ClaudeSessions(fake.start);
    await collect(pool.runTurn(turn("hi", null)));
    const ac = new AbortController();
    const running = collect(pool.runTurn(turn("hang", "s1", { signal: ac.signal })));
    await new Promise((r) => setTimeout(r, 10));
    ac.abort();
    // The hung fake never answers again; Stop still ends the turn.
    await running;
    expect(fake.closedCount()).toBe(1);
    await collect(pool.runTurn(turn("after", "s1")));
    expect(fake.started.map((s) => s.resume)).toEqual([undefined, "s1"]);
    pool.closeAll();
  });

  it("starts a new process when the folder changes", async () => {
    const fake = fakeClaude();
    const pool = new ClaudeSessions(fake.start);
    await collect(pool.runTurn(turn("hi", null)));
    await collect(pool.runTurn(turn("there", "s1", { cwd: "/other" })));
    expect(fake.started).toEqual([
      { resume: undefined, cwd: "/repo" },
      { resume: "s1", cwd: "/other" },
    ]);
    pool.closeAll();
  });
});
