#!/usr/bin/env node
// Scriptable JSON-RPC agent used to test process + protocol edge cases.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

if (process.argv.includes("--ignore-sigterm")) {
  // Act like a stubborn agent: ignore SIGTERM and keep running after stdin closes.
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1000);
}
if (process.argv.includes("--version")) {
  console.log("fake-agent 1.2.3");
  process.exit(0);
}
process.stderr.write("fake-agent starting\n");

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
const waiting = new Map();
let nextId = 1000;

createInterface({ input: process.stdin }).on("line", async (line) => {
  const msg = JSON.parse(line);
  if (!msg.method) {
    waiting.get(msg.id)?.(msg);
    return;
  }
  const { id, method, params } = msg;
  switch (method) {
    case "echo":
      return send({ id, result: params });
    case "fail":
      return send({ id, error: { code: 42, message: "nope" } });
    case "garbage":
      process.stdout.write("this is not json\n");
      process.stdout.write('{"partial":');
      setTimeout(() => {
        process.stdout.write('"line"}\n');
        send({ id, result: "after garbage" });
      }, 20);
      return;
    case "notify":
      send({ method: "progress", params: { n: 1 } });
      send({ method: "progress", params: { n: 2 } });
      return send({ id, result: "done" });
    case "ask": {
      const reqId = nextId++;
      const answer = new Promise((r) => waiting.set(reqId, r));
      send({ id: reqId, method: params?.method ?? "approve", params: { what: "rm -rf build" } });
      const reply = await answer;
      return send({ id, result: reply.result ?? { error: reply.error } });
    }
    case "spawnChild": {
      const child = spawn("sleep", ["60"], { stdio: "ignore" });
      return send({ id, result: { pid: child.pid } });
    }
    case "crash":
      process.stderr.write("fatal: something broke\n");
      process.exit(3);
      return;
    case "hang":
      return;
    default:
      return send({ id, error: { code: -32601, message: `unknown ${method}` } });
  }
});
