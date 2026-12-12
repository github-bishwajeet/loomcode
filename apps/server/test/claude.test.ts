import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { translate } from "../src/providers/claude.js";

const stream = (delta: unknown) =>
  ({
    type: "stream_event",
    parent_tool_use_id: null,
    event: { type: "content_block_delta", index: 0, delta },
  }) as unknown as SDKMessage;

describe("claude translate", () => {
  it("streams answer text and thinking separately", () => {
    expect([...translate(stream({ type: "text_delta", text: "Hi" }))]).toEqual([
      { kind: "delta", text: "Hi" },
    ]);
    expect([...translate(stream({ type: "thinking_delta", thinking: "Hmm" }))]).toEqual([
      { kind: "delta", text: "Hmm", reasoning: true },
    ]);
  });

  it("records finished thinking as a reasoning event", () => {
    const m = {
      type: "assistant",
      parent_tool_use_id: null,
      message: {
        content: [
          { type: "thinking", thinking: " Look at the tests first. ", signature: "" },
          { type: "text", text: "Done." },
        ],
      },
    } as unknown as SDKMessage;
    expect([...translate(m)]).toEqual([
      { kind: "event", body: { type: "reasoning.text", text: "Look at the tests first." } },
      { kind: "event", body: { type: "assistant.text", text: "Done." } },
    ]);
  });
});

describe("claude always-allow", () => {
  it("allows per site, all edits, or a suggested command prefix", async () => {
    const { alwaysFor } = await import("../src/providers/claude.js");
    expect(alwaysFor("WebFetch", { url: "https://docs.example.com/a" })).toEqual({
      key: "WebFetch:docs.example.com",
      label: "Always allow docs.example.com",
    });
    expect(alwaysFor("Write", {})?.key).toBe("edits");
    expect(
      alwaysFor("Bash", { command: "npm test -- x" }, [
        {
          type: "addRules",
          behavior: "allow",
          destination: "localSettings",
          rules: [{ toolName: "Bash", ruleContent: "npm test:*" }],
        },
      ]),
    ).toEqual({ key: "Bash:npm test", label: "Always allow npm test" });
    expect(alwaysFor("Bash", { command: "rm -rf x" })).toBeUndefined();
  });
});
