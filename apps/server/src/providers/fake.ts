import type { ProviderAdapter, ProviderOutput, TurnInput } from "./types.js";

/**
 * Deterministic provider for tests and offline UI work (LOOM_PROVIDER=fake).
 * Prompt keywords: "tool" → asks approval for a Write; "slow" → waits until interrupted;
 * "fail" → throws.
 */
export const fakeProvider: ProviderAdapter = {
  id: "fake",
  async *runTurn(input: TurnInput): AsyncGenerator<ProviderOutput> {
    yield { kind: "session", sessionId: input.sessionId ?? "fake-session", model: "fake-model" };
    if (input.prompt.includes("fail")) throw new Error("fake failure");
    if (input.prompt.includes("slow")) {
      await new Promise<void>((resolve) => input.signal.addEventListener("abort", () => resolve()));
      return;
    }
    if (input.prompt.includes("tool")) {
      const toolInput = { file_path: `${input.cwd}/fake.txt`, content: "hello\n" };
      const decision = await input.requestApproval("Write", toolInput, input.signal);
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
      body: { type: "turn.completed", outcome: "success", costUsd: 0, durationMs: 1 },
    };
  },
};
