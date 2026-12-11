import { query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { ProviderAdapter, ProviderOutput, TurnInput } from "./types.js";

const MAX_RESULT_CHARS = 20_000;

function stringifyToolResult(content: unknown): string {
  let text: string;
  if (typeof content === "string") text = content;
  else if (Array.isArray(content))
    text = content
      .map((b: { type?: string; text?: string }) => (b.type === "text" ? b.text : `[${b.type}]`))
      .join("\n");
  else text = JSON.stringify(content ?? "");
  return text.length > MAX_RESULT_CHARS
    ? `${text.slice(0, MAX_RESULT_CHARS)}\n… (truncated)`
    : text;
}

/** Translates one SDK message into zero or more Loom outputs. Exported for tests. */
export function* translate(m: SDKMessage): Generator<ProviderOutput> {
  switch (m.type) {
    case "system":
      if (m.subtype === "init") yield { kind: "session", sessionId: m.session_id, model: m.model };
      return;
    case "stream_event": {
      if (m.parent_tool_use_id) return; // ignore sub-agent streams
      const e = m.event;
      if (e.type === "content_block_delta" && e.delta.type === "text_delta")
        yield { kind: "delta", text: e.delta.text };
      return;
    }
    case "assistant": {
      if (m.parent_tool_use_id) return;
      for (const block of m.message.content) {
        if (block.type === "text" && block.text.trim())
          yield { kind: "event", body: { type: "assistant.text", text: block.text } };
        else if (block.type === "tool_use")
          yield {
            kind: "event",
            body: { type: "tool.call", toolUseId: block.id, name: block.name, input: block.input },
          };
      }
      return;
    }
    case "user": {
      if (m.parent_tool_use_id) return;
      const content = m.message.content;
      if (!Array.isArray(content)) return;
      for (const block of content) {
        if (block.type === "tool_result")
          yield {
            kind: "event",
            body: {
              type: "tool.result",
              toolUseId: block.tool_use_id,
              isError: block.is_error === true,
              content: stringifyToolResult(block.content),
            },
          };
      }
      return;
    }
    case "result":
      yield {
        kind: "event",
        body: {
          type: "turn.completed",
          outcome: m.subtype === "success" && !m.is_error ? "success" : "error",
          message: m.subtype === "success" ? undefined : m.subtype.replaceAll("_", " "),
          costUsd: m.total_cost_usd,
          durationMs: m.duration_ms,
        },
      };
      return;
  }
}

export const claudeProvider: ProviderAdapter = {
  id: "claude",
  async *runTurn(input: TurnInput) {
    const abortController = new AbortController();
    input.signal.addEventListener("abort", () => abortController.abort(), { once: true });
    const stderr: string[] = [];

    const q = query({
      prompt: input.prompt,
      options: {
        cwd: input.cwd,
        resume: input.sessionId ?? undefined,
        abortController,
        includePartialMessages: true,
        permissionMode: "default",
        systemPrompt: { type: "preset", preset: "claude_code" },
        stderr: (d) => {
          stderr.push(d);
          if (stderr.length > 50) stderr.shift();
        },
        canUseTool: async (toolName, toolInput, { signal }) => {
          const decision = await input.requestApproval(toolName, toolInput, signal);
          return decision === "allow"
            ? { behavior: "allow", updatedInput: toolInput }
            : { behavior: "deny", message: "The user denied this action." };
        },
      },
    });

    try {
      for await (const m of q) yield* translate(m);
    } catch (err) {
      if (input.signal.aborted) return; // orchestrator records the interruption
      const detail = stderr.join("").trim().split("\n").slice(-5).join("\n");
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(detail ? `${message}\n${detail}` : message);
    }
  },
};
