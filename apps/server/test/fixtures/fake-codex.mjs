#!/usr/bin/env node
// Fake `codex app-server` speaking the v2 protocol shapes captured from codex-cli 0.177.3.
// Prompt keywords drive scenarios: cmd, patch, perm, ask, elicit, fail, crash, slow, unknown.
import { createInterface } from "node:readline";

const signedOut = process.env.FAKE_CODEX_SIGNED_OUT === "1";
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const threads = new Map(); // id -> { cwd, model }
const waiting = new Map();
let nextReq = 500;
let seq = 0;
const uid = () =>
  `01a2${(++seq).toString(16).padStart(4, "0")}-0000-7000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`;
const ask = (method, params) => {
  const id = nextReq++;
  send({ id, method, params });
  return new Promise((r) => waiting.set(id, r));
};
const note = (method, params) => send({ method, params });
const running = new Map(); // threadId -> { turnId, interrupted }

async function runTurn(threadId, turnId, text) {
  const t = running.get(threadId);
  const done = (status, error = null) => {
    running.delete(threadId);
    note("turn/completed", {
      threadId,
      turn: { id: turnId, items: [], status, error, durationMs: 12 },
    });
  };
  note("turn/started", { threadId, turn: { id: turnId, status: "inProgress" } });
  note("item/completed", {
    threadId,
    turnId,
    item: { type: "userMessage", id: uid(), content: [{ type: "text", text }] },
  });
  if (text.includes("crash")) {
    process.stderr.write("thread 'main' panicked at fake crash\n");
    process.exit(101);
  }
  if (text.includes("slow")) {
    if (!t.interrupted) await new Promise((r) => (t.wake = r));
    return done("interrupted");
  }
  if (text.includes("fail")) {
    note("error", { threadId, turnId, willRetry: true, error: { message: "Reconnecting... 1/5" } });
    return done("failed", {
      message: "unexpected status 401 Unauthorized",
      additionalDetails: null,
    });
  }
  if (text.includes("unknown")) {
    note("item/completed", { threadId, turnId, item: { type: "hologram", id: uid() } });
    note("item/completed", { threadId, turnId, item: { type: "hologram", id: uid() } });
  }
  if (text.includes("cmd")) {
    const itemId = uid();
    const item = {
      type: "commandExecution",
      id: itemId,
      command: "ls -la",
      cwd: threads.get(threadId).cwd,
      status: "inProgress",
      aggregatedOutput: null,
      exitCode: null,
    };
    note("item/started", { threadId, turnId, item });
    const r = await ask("item/commandExecution/requestApproval", {
      kind: "command",
      threadId,
      turnId,
      itemId,
      command: "ls -la",
      cwd: item.cwd,
      reason: "List files",
    });
    const ok = r.result?.decision === "accept" || r.result?.decision === "acceptForSession";
    note("item/completed", {
      threadId,
      turnId,
      item: {
        ...item,
        status: ok ? "completed" : "declined",
        aggregatedOutput: ok ? "a.txt\nb.txt\n" : null,
        exitCode: ok ? 0 : null,
      },
    });
    note("item/agentMessage/delta", {
      threadId,
      turnId,
      itemId: "m1",
      delta: `decision=${r.result?.decision}`,
    });
  }
  if (text.includes("patch")) {
    const itemId = uid();
    const item = {
      type: "fileChange",
      id: itemId,
      status: "inProgress",
      changes: [
        {
          path: "a.txt",
          kind: { type: "update", move_path: null },
          diff: "@@ -1 +1 @@\n-hi\n+hello\n",
        },
      ],
    };
    note("item/started", { threadId, turnId, item });
    const r = await ask("item/fileChange/requestApproval", {
      threadId,
      turnId,
      itemId,
      reason: null,
    });
    const ok = r.result?.decision?.startsWith("accept");
    note("item/completed", {
      threadId,
      turnId,
      item: { ...item, status: ok ? "completed" : "declined" },
    });
  }
  if (text.includes("perm")) {
    const r = await ask("item/permissions/requestApproval", {
      threadId,
      turnId,
      itemId: uid(),
      cwd: "/",
      reason: "Needs network",
      permissions: { network: { enabled: true }, fileSystem: null },
    });
    note("item/agentMessage/delta", {
      threadId,
      turnId,
      itemId: "m1",
      delta: `perm=${JSON.stringify(r.result)}`,
    });
  }
  if (text.includes("ask")) {
    const r = await ask("item/tool/requestUserInput", {
      threadId,
      turnId,
      itemId: uid(),
      questions: [],
    });
    note("item/agentMessage/delta", {
      threadId,
      turnId,
      itemId: "m1",
      delta: `answers=${JSON.stringify(r.result)}`,
    });
  }
  if (text.includes("elicit")) {
    const r = await ask("mcpServer/elicitation/request", { threadId, turnId, serverName: "x" });
    note("item/agentMessage/delta", {
      threadId,
      turnId,
      itemId: "m1",
      delta: `elicit=${r.result?.action}`,
    });
  }
  note("item/completed", {
    threadId,
    turnId,
    item: { type: "reasoning", id: uid(), summary: ["Thinking about it"], content: [] },
  });
  const reply = `Codex says: ${text}`;
  for (const w of reply.split(/(?<= )/))
    note("item/agentMessage/delta", { threadId, turnId, itemId: "m2", delta: w });
  note("item/completed", {
    threadId,
    turnId,
    item: { type: "agentMessage", id: "m2", text: reply },
  });
  done("completed");
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (!msg.method) return waiting.get(msg.id)?.(msg);
  const { id, method, params = {} } = msg;
  const ok = (result) => send({ id, result });
  const fail = (message) => send({ id, error: { code: -32600, message } });
  switch (method) {
    case "initialize":
      return ok({ userAgent: "fake-codex/0.177.3", codexHome: "/tmp", platformOs: "macos" });
    case "initialized":
      return;
    case "account/read":
      return ok(
        signedOut
          ? { account: null, requiresOpenaiAuth: true }
          : { account: { type: "chatgpt", email: "x@y" }, requiresOpenaiAuth: true },
      );
    case "model/list":
      return ok({
        data: [
          { id: "gpt-a", model: "gpt-a", displayName: "GPT A", hidden: false },
          { id: "secret", model: "secret", displayName: "Hidden", hidden: true },
        ],
        nextCursor: null,
      });
    case "thread/start": {
      const tid = uid();
      threads.set(tid, {
        cwd: params.cwd,
        model: params.model ?? "gpt-a",
        policy: params.approvalPolicy,
      });
      return ok({
        thread: { id: tid },
        model: params.model ?? "gpt-a",
        approvalPolicy: params.approvalPolicy,
      });
    }
    case "thread/resume":
      if (!threads.has(params.threadId))
        return fail(`no rollout found for thread id ${params.threadId}`);
      return ok({ thread: { id: params.threadId }, model: threads.get(params.threadId).model });
    case "turn/start": {
      if (!threads.has(params.threadId)) return fail("thread not found");
      const turnId = uid();
      running.set(params.threadId, { turnId });
      ok({ turn: { id: turnId, status: "inProgress", items: [] } });
      const text = params.input?.[0]?.text ?? "";
      setTimeout(() => runTurn(params.threadId, turnId, text), 5);
      return;
    }
    case "turn/interrupt": {
      const t = running.get(params.threadId);
      if (!t || t.turnId !== params.turnId) return fail("no active turn");
      ok({});
      t.interrupted = true;
      t.wake?.();
      return;
    }
    default:
      return send({ id, error: { code: -32601, message: `unknown method ${method}` } });
  }
});
