import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import {
  type PermissionUpdate,
  query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { findBinary, runQuick } from "../agents/detect.js";
import type { Detection, ProviderAdapter, ProviderOutput, TurnInput } from "./types.js";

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

/** A one-message stream: the text plus each image inline, so Claude sees the pictures. */
async function* withImages(
  text: string,
  images: TurnInput["images"],
): AsyncGenerator<SDKUserMessage> {
  const content = [
    ...images.map((image) => ({
      type: "image" as const,
      source: {
        type: "base64" as const,
        media_type: image.mediaType as "image/png",
        data: readFileSync(image.path).toString("base64"),
      },
    })),
    ...(text.trim() ? [{ type: "text" as const, text }] : []),
  ];
  yield { type: "user", message: { role: "user", content }, parent_tool_use_id: null };
}

/** Claude's TodoWrite list as plan steps. */
function todoSteps(input: unknown) {
  const todos = (input as { todos?: unknown } | null)?.todos;
  if (!Array.isArray(todos)) return [];
  return todos.map((t: { content?: unknown; activeForm?: unknown; status?: unknown }) => ({
    text: String(t.status === "in_progress" && t.activeForm ? t.activeForm : (t.content ?? "")),
    status:
      t.status === "completed" || t.status === "in_progress"
        ? (t.status as "completed" | "in_progress")
        : ("pending" as const),
  }));
}

/**
 * Claude Code's task tools (TaskCreate, TaskUpdate…) replace TodoWrite in newer versions. They
 * work by id, so the list is rebuilt here from the calls. Kept per session, across turns.
 */
export type TaskList = {
  tasks: Map<string, { subject: string; activeForm?: string; status: PlanStatus }>;
  /** TaskCreate calls waiting for their result (which carries the new id). */
  creating: Map<string, { subject: string; activeForm?: string }>;
  /** Task tool calls whose results aren't shown. */
  quiet: Set<string>;
};
type PlanStatus = "pending" | "in_progress" | "completed";
const TASK_TOOLS = new Set(["TaskCreate", "TaskUpdate", "TaskGet", "TaskList"]);

export const newTaskList = (): TaskList => ({
  tasks: new Map(),
  creating: new Map(),
  quiet: new Set(),
});

function taskSteps(list: TaskList) {
  return [...list.tasks.values()].map((t) => ({
    text: t.status === "in_progress" && t.activeForm ? t.activeForm : t.subject,
    status: t.status,
  }));
}

function trackTask(list: TaskList, toolUseId: string, name: string, input: unknown) {
  const i = (input ?? {}) as Record<string, unknown>;
  list.quiet.add(toolUseId);
  if (name === "TaskCreate") {
    list.creating.set(toolUseId, {
      subject: String(i.subject ?? ""),
      activeForm: typeof i.activeForm === "string" ? i.activeForm : undefined,
    });
    return null;
  }
  if (name !== "TaskUpdate") return null;
  const id = String(i.taskId ?? "");
  const task = list.tasks.get(id);
  if (!task) return null;
  if (i.status === "deleted") list.tasks.delete(id);
  else {
    if (i.status === "pending" || i.status === "in_progress" || i.status === "completed")
      task.status = i.status;
    if (typeof i.subject === "string") task.subject = i.subject;
    if (typeof i.activeForm === "string") task.activeForm = i.activeForm;
  }
  return taskSteps(list);
}

function taskCreated(list: TaskList, toolUseId: string, structured: unknown, content: unknown) {
  const pending = list.creating.get(toolUseId);
  list.creating.delete(toolUseId);
  if (!pending) return null;
  const fromResult = (structured as { task?: { id?: unknown } } | undefined)?.task?.id;
  const text = typeof content === "string" ? content : JSON.stringify(content ?? "");
  const id = fromResult != null ? String(fromResult) : /#(\w+)/.exec(text)?.[1];
  if (!id) return null;
  list.tasks.set(id, { ...pending, status: "pending" });
  return taskSteps(list);
}

/** Task lists by session id, so a follow-up turn keeps updating the same list. */
const sessionTasks = new Map<string, TaskList>();

const EDIT_TOOLS = ["Edit", "MultiEdit", "Write", "NotebookEdit"];

/**
 * The "always allow in this thread" choice for a request: per site for WebFetch, all edits at
 * once, and for commands the prefix Claude Code itself suggests (like `npm test`). Exported for
 * tests.
 */
export function alwaysFor(
  toolName: string,
  toolInput: Record<string, unknown>,
  suggestions: PermissionUpdate[] = [],
): { key: string; label: string } | undefined {
  if (toolName === "WebFetch") {
    try {
      const host = new URL(String(toolInput.url)).hostname;
      return { key: `WebFetch:${host}`, label: `Always allow ${host}` };
    } catch {
      return undefined;
    }
  }
  if (EDIT_TOOLS.includes(toolName)) return { key: "edits", label: "Always allow edits" };
  if (toolName === "Bash") {
    for (const s of suggestions)
      if (s.type === "addRules" && s.behavior === "allow")
        for (const r of s.rules) {
          const prefix = r.toolName === "Bash" ? r.ruleContent?.replace(/:\*$/, "").trim() : "";
          if (prefix) return { key: `Bash:${prefix}`, label: `Always allow ${prefix}` };
        }
    return undefined;
  }
  return { key: toolName, label: `Always allow ${toolName}` };
}

/** Translates one SDK message into zero or more Rig outputs. Exported for tests. */
export function* translate(
  m: SDKMessage,
  tasks: TaskList = newTaskList(),
): Generator<ProviderOutput> {
  switch (m.type) {
    case "system":
      if (m.subtype === "init")
        yield {
          kind: "session",
          sessionId: m.session_id,
          model: m.model,
          commands: m.slash_commands,
        };
      return;
    case "stream_event": {
      if (m.parent_tool_use_id) return; // ignore sub-agent streams
      const e = m.event;
      if (e.type !== "content_block_delta") return;
      if (e.delta.type === "text_delta") yield { kind: "delta", text: e.delta.text };
      else if (e.delta.type === "thinking_delta" && e.delta.thinking)
        yield { kind: "delta", text: e.delta.thinking, reasoning: true };
      return;
    }
    case "assistant": {
      if (m.parent_tool_use_id) return;
      for (const block of m.message.content) {
        if (block.type === "thinking" && block.thinking.trim())
          yield { kind: "event", body: { type: "reasoning.text", text: block.thinking.trim() } };
        else if (block.type === "text" && block.text.trim())
          yield { kind: "event", body: { type: "assistant.text", text: block.text } };
        else if (block.type === "tool_use" && block.name === "TodoWrite")
          yield { kind: "event", body: { type: "plan.updated", steps: todoSteps(block.input) } };
        else if (block.type === "tool_use" && TASK_TOOLS.has(block.name)) {
          const steps = trackTask(tasks, block.id, block.name, block.input);
          if (steps) yield { kind: "event", body: { type: "plan.updated", steps } };
        } else if (block.type === "tool_use")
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
        // A created task gets its id in the result; later updates refer to it.
        if (block.type === "tool_result" && tasks.creating.has(block.tool_use_id)) {
          const steps = taskCreated(tasks, block.tool_use_id, m.tool_use_result, block.content);
          if (steps) yield { kind: "event", body: { type: "plan.updated", steps } };
          continue;
        }
        if (block.type === "tool_result" && tasks.quiet.has(block.tool_use_id)) continue;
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

/**
 * The desktop app downloads its Claude binary on first launch instead of shipping it (see
 * apps/desktop/src/runtime.ts) and passes the path here. Null when this isn't the desktop app.
 */
function managedClaudeBinary(): string | null {
  return process.env.RIG_CLAUDE_BIN || null;
}

/** The Claude binary Rig runs: the desktop app's download, or the copy inside the Agent SDK. */
export function claudeExecutable(): string | null {
  const managed = managedClaudeBinary();
  if (managed) return existsSync(managed) ? managed : null;
  return sdkClaudeBinary();
}

/** The Claude binary shipped inside the Agent SDK (works even when `claude` isn't installed). */
function sdkClaudeBinary(): string | null {
  const pkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`;
  const tryResolve = (from: string) => {
    try {
      return join(dirname(createRequire(from).resolve(pkg)), "claude");
    } catch {
      return null;
    }
  };
  const fromHere = tryResolve(import.meta.url);
  if (fromHere) return fromHere;
  try {
    const sdk = realpathSync(
      dirname(createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk")),
    );
    return tryResolve(join(sdk, "sdk.mjs"));
  } catch {
    return null;
  }
}

const THIRD_PARTY_ENV = [
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
];

export async function detectClaude(): Promise<Detection> {
  const base = { ok: true, installed: true, version: null, fix: null };
  const managed = managedClaudeBinary();
  if (managed && !existsSync(managed))
    return {
      ok: false,
      installed: false,
      version: null,
      signedIn: null,
      detail: "Rig is still downloading Claude. It's ready in a minute or two.",
      fix: null,
    };
  if (process.env.ANTHROPIC_API_KEY)
    return { ...base, signedIn: true, detail: "ANTHROPIC_API_KEY is set" };
  const viaEnv = THIRD_PARTY_ENV.find((k) => process.env[k] === "1" || process.env[k] === "true");
  const onPath = findBinary(["claude"]);
  const bin = onPath ?? claudeExecutable();
  // Without a `claude` on PATH, sign in with the copy bundled inside Rig.
  const signIn = onPath || !bin ? "claude auth login" : `'${bin}' auth login`;
  if (!bin)
    return {
      ...base,
      signedIn: viaEnv ? true : null,
      detail: viaEnv
        ? `${viaEnv} is set`
        : "Could not check sign-in. Sign in with the command below, or set ANTHROPIC_API_KEY.",
      fix: viaEnv ? null : "claude auth login",
    };
  const r = await runQuick(bin, ["auth", "status"], 15_000);
  try {
    const s = JSON.parse(r.stdout) as {
      loggedIn?: boolean;
      authMethod?: string;
      apiProvider?: string;
    };
    if (s.loggedIn)
      return {
        ...base,
        signedIn: true,
        detail: `Signed in (${s.apiProvider ?? s.authMethod ?? "claude"})`,
      };
    if (viaEnv) return { ...base, signedIn: true, detail: `${viaEnv} is set` };
    return {
      ...base,
      ok: false,
      signedIn: false,
      detail: "Not signed in",
      fix: signIn,
    };
  } catch {
    return {
      ...base,
      signedIn: viaEnv ? true : null,
      detail: viaEnv ? `${viaEnv} is set` : "Could not read `claude auth status` output",
    };
  }
}

export const claudeProvider: ProviderAdapter = {
  id: "claude",
  name: "Claude Code",
  capabilities: { approvals: "per-tool", resume: true },
  detect: detectClaude,
  // Aliases resolve to the latest model of each family, also on Bedrock and Vertex.
  listModels: async () => [
    { id: "opus", label: "Opus (latest)" },
    { id: "sonnet", label: "Sonnet (latest)" },
    { id: "haiku", label: "Haiku (latest)" },
  ],
  async *runTurn(input: TurnInput) {
    const abortController = new AbortController();
    input.signal.addEventListener("abort", () => abortController.abort(), { once: true });
    const stderr: string[] = [];

    const q = query({
      prompt: input.images.length ? withImages(input.prompt, input.images) : input.prompt,
      options: {
        cwd: input.cwd,
        pathToClaudeCodeExecutable: claudeExecutable() ?? undefined,
        resume: input.sessionId ?? undefined,
        model: input.model ?? undefined,
        abortController,
        includePartialMessages: true,
        // Turns on Claude Code's task tools, which Rig shows as the plan above the composer.
        env: { ...process.env, CLAUDE_CODE_ENABLE_TODO_TOOLS: "1" },
        permissionMode: "default",
        systemPrompt: { type: "preset", preset: "claude_code" },
        stderr: (d) => {
          stderr.push(d);
          if (stderr.length > 50) stderr.shift();
        },
        canUseTool: async (toolName, toolInput, { signal, suggestions }) => {
          // Searching the web only reads; Claude Code asks anyway, which gets tiring fast.
          if (toolName === "WebSearch") return { behavior: "allow", updatedInput: toolInput };
          const always = alwaysFor(toolName, toolInput, suggestions);
          const { decision } = await input.requestApproval(
            { toolName, input: toolInput, always },
            signal,
          );
          return decision === "allow"
            ? { behavior: "allow", updatedInput: toolInput }
            : { behavior: "deny", message: "The user denied this action." };
        },
      },
    });

    try {
      let tasks = (input.sessionId && sessionTasks.get(input.sessionId)) || newTaskList();
      for await (const m of q) {
        if (m.type === "system" && m.subtype === "init") {
          tasks = sessionTasks.get(m.session_id) ?? tasks;
          sessionTasks.set(m.session_id, tasks);
        }
        yield* translate(m, tasks);
      }
    } catch (err) {
      if (input.signal.aborted) return; // orchestrator records the interruption
      const detail = stderr.join("").trim().split("\n").slice(-5).join("\n");
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(detail ? `${message}\n${detail}` : message);
    }
  },
};
