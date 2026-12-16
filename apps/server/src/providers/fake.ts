import type { ProviderAdapter, ProviderOutput, TurnInput } from "./types.js";

const fakeDetect = async () => ({
  ok: true,
  installed: true,
  version: "1.0.0",
  signedIn: true,
  detail: "Fake provider for tests",
  fix: null,
});

/**
 * Deterministic provider for tests and offline UI work (RIG_PROVIDER=fake).
 * Prompt keywords: "tool" → asks approval for a Write; "slow" → waits until interrupted
 * (after a session event); "mute" → waits with no output at all; "fail" → throws;
 * "choose" → approval with agent-provided options.
 */
export const fakeProvider: ProviderAdapter = {
  id: "fake",
  name: "Fake",
  capabilities: { approvals: "per-tool", resume: true },
  detect: fakeDetect,
  listModels: async () => [
    { id: "fake-large", label: "Fake Large" },
    { id: "fake-small", label: "Fake Small" },
  ],
  async *runTurn(input: TurnInput): AsyncGenerator<ProviderOutput> {
    if (input.prompt.includes("mute")) {
      if (!input.signal.aborted)
        await new Promise<void>((resolve) =>
          input.signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      return;
    }
    yield {
      kind: "session",
      sessionId: input.sessionId ?? "fake-session",
      model: input.model ?? "fake-model",
    };
    if (input.prompt.includes("fail")) throw new Error("fake failure");
    if (input.prompt.includes("slow")) {
      if (!input.signal.aborted)
        await new Promise<void>((resolve) =>
          input.signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      return;
    }
    if (input.prompt.includes("choose")) {
      const answer = await input.requestApproval(
        {
          toolName: "Bash",
          input: { command: "ls" },
          kind: "command",
          title: "Run ls",
          options: [
            { id: "once", label: "Allow once", kind: "allow" },
            { id: "always", label: "Always allow", kind: "allow" },
            { id: "no", label: "Reject", kind: "deny" },
          ],
        },
        input.signal,
      );
      yield { kind: "event", body: { type: "assistant.text", text: `picked ${answer.optionId}` } };
    }
    if (input.prompt.includes("cmd")) {
      const cmdInput = { command: "echo hi" };
      const { decision } = await input.requestApproval(
        { toolName: "Bash", input: cmdInput, kind: "command" },
        input.signal,
      );
      yield {
        kind: "event",
        body: { type: "assistant.text", text: decision === "allow" ? "ran cmd" : "denied cmd" },
      };
    }
    if (input.prompt.includes("tool")) {
      const toolInput = { file_path: `${input.cwd}/fake.txt`, content: "hello\n" };
      const { decision } = await input.requestApproval(
        { toolName: "Write", input: toolInput, kind: "file" },
        input.signal,
      );
      yield {
        kind: "event",
        body: { type: "tool.call", toolUseId: "t1", name: "Write", input: toolInput },
      };
      yield {
        kind: "event",
        body: {
          type: "tool.result",
          toolUseId: "t1",
          isError: decision === "deny",
          content: decision === "allow" ? "File written" : "The user denied this action.",
        },
      };
    }
    const reply = `You said: ${input.prompt}`;
    for (const word of reply.split(/(?<= )/)) yield { kind: "delta", text: word };
    yield { kind: "event", body: { type: "assistant.text", text: reply } };
    yield {
      kind: "event",
      body: {
        type: "turn.completed",
        outcome: "success",
        costUsd: 0.012,
        tokens: 1500,
        durationMs: 1,
      },
    };
  },
};
