#!/usr/bin/env node
// Fake `cursor-agent -p --output-format stream-json` (shapes from cursor-agent 2026.01.28).
// Prompt keywords: tool, pb, think, fail, unauth, slow, crash, nolf. Chats persist in $FAKE_CURSOR_DIR.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const val = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : null);
const prompt = argv[argv.indexOf("--") + 1] ?? "";
const dir = process.env.FAKE_CURSOR_DIR ?? join(tmpdir(), "fake-cursor");
mkdirSync(dir, { recursive: true });
const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

let sid = val("--resume");
if (sid && !existsSync(join(dir, sid))) {
  process.stderr.write(`Error: chat ${sid} not found\n`);
  process.exit(1);
}
if (prompt.includes("unauth")) {
  process.stderr.write("Error: Not logged in. Run cursor-agent login\n");
  process.exit(1);
}
sid ??= `chat-${process.pid}-${Date.now()}`;
writeFileSync(join(dir, sid), JSON.stringify({ mode: flag("--force") ? "force" : val("--mode") }));
out({
  type: "system",
  subtype: "init",
  apiKeySource: "login",
  cwd: val("--workspace"),
  session_id: sid,
  model: val("--model") ?? "Auto",
  permissionMode: "default",
});
out({
  type: "user",
  message: { role: "user", content: [{ type: "text", text: prompt }] },
  session_id: sid,
});

const main = async () => {
  if (prompt.includes("crash")) {
    process.stderr.write("panic: fake cursor crash\n");
    process.exit(9);
  }
  if (prompt.includes("fail")) {
    process.stderr.write("Error: model overloaded\n");
    process.exit(1);
  }
  if (prompt.includes("slow")) {
    setInterval(() => {}, 1000);
    return;
  }
  if (prompt.includes("think")) {
    out({ type: "thinking", subtype: "delta", text: "Hmm ", session_id: sid });
    out({ type: "thinking", subtype: "delta", text: "ok.", session_id: sid });
    out({ type: "thinking", subtype: "completed", session_id: sid });
  }
  out({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "text", text: `mode=${flag("--force") ? "force" : val("--mode")} ` }],
    },
    session_id: sid,
  });
  if (prompt.includes("tool")) {
    const call_id = "call-1";
    const tool = { shellToolCall: { args: { command: "ls" } } };
    out({ type: "tool_call", subtype: "started", call_id, tool_call: tool, session_id: sid });
    out({
      type: "tool_call",
      subtype: "completed",
      call_id,
      tool_call: {
        shellToolCall: {
          args: { command: "ls" },
          result: { success: { stdout: "a.txt\n", stderr: "", exitCode: 0 } },
        },
      },
      session_id: sid,
    });
  }
  if (prompt.includes("pb")) {
    const call_id = "call-2";
    out({
      type: "tool_call",
      subtype: "started",
      call_id,
      tool_call: { tool: { case: "readToolCall", value: { args: { path: "/x/readme.md" } } } },
      session_id: sid,
    });
    out({
      type: "tool_call",
      subtype: "completed",
      call_id,
      tool_call: {
        tool: {
          case: "readToolCall",
          value: { args: { path: "/x/readme.md" }, result: { success: { content: "# Hi" } } },
        },
      },
      session_id: sid,
    });
  }
  out({
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: `Cursor says: ${prompt}` }] },
    session_id: sid,
  });
  const result = JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    duration_ms: 9,
    result: "done",
    session_id: sid,
  });
  if (prompt.includes("nolf")) process.stdout.write(result);
  else process.stdout.write(`${result}\n`);
};
main();
