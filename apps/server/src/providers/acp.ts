/**
 * Generic adapter for agents speaking the Agent Client Protocol (ACP v1) over stdio:
 * Gemini CLI (`gemini --acp`) and OpenCode (`opencode acp`).
 * One agent process per provider serves every Rig thread; sessions are routed by session id.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  ApprovalKind,
  ApprovalOption,
  EventBody,
  ModelOption,
  ProviderCapabilities,
  ProviderId,
} from "@rigcode/contracts";
import { findBinary, runQuick } from "../agents/detect.js";
import { JsonRpcPeer, RpcError } from "../agents/json-rpc.js";
import { AgentProcess } from "../agents/process.js";
import { AsyncQueue } from "../agents/queue.js";
import { VERSION } from "../config.js";
import { cliDetector } from "./registry.js";
import {
  type ApprovalRequest,
  type Detection,
  type ProviderAdapter,
  type ProviderOutput,
  promptWithImagePaths,
  type TurnInput,
} from "./types.js";

const MAX_OUTPUT_CHARS = 20_000;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const truncate = (s: string) =>
  s.length > MAX_OUTPUT_CHARS ? `${s.slice(0, MAX_OUTPUT_CHARS)}\n… (truncated)` : s;

// ---------- Translation (pure, unit-tested) ----------

type ToolState = {
  id: string;
  kind: string;
  title: string;
  rawInput: Json;
  content: unknown[];
  locations: unknown[];
  emitted: boolean;
  done: boolean;
};

export type AcpTurnState = {
  tools: Map<string, ToolState>;
  text: string;
  thought: string;
  messageId: string | null;
  unknown: Set<string>;
};

export const newAcpTurnState = (): AcpTurnState => ({
  tools: new Map(),
  text: "",
  thought: "",
  messageId: null,
  unknown: new Set(),
});

const ev = (body: EventBody): ProviderOutput => ({ kind: "event", body });

/** Emits buffered message/thought text as persisted events. */
export function flushText(state: AcpTurnState): ProviderOutput[] {
  const out: ProviderOutput[] = [];
  if (state.thought.trim()) out.push(ev({ type: "reasoning.text", text: state.thought.trim() }));
  if (state.text.trim()) out.push(ev({ type: "assistant.text", text: state.text }));
  state.thought = "";
  state.text = "";
  return out;
}

/** Maps an ACP tool call onto the Rig tool card that renders it best. */
export function toolCard(
  t: Pick<ToolState, "kind" | "title" | "rawInput" | "content" | "locations">,
): {
  name: string;
  input: Json;
} {
  const raw = t.rawInput;
  const firstPath = str(obj(t.locations[0]).path);
  const path =
    str(raw.filePath) || str(raw.file_path) || str(raw.path) || str(raw.absolute_path) || firstPath;
  const diff = t.content.map(obj).find((c) => c.type === "diff");
  switch (t.kind) {
    case "execute":
      return {
        name: "Bash",
        input: {
          command: str(raw.command) || t.title,
          description: str(raw.description) || undefined,
        },
      };
    case "edit":
    case "delete":
    case "move":
      if (diff) {
        const oldText = typeof diff.oldText === "string" ? diff.oldText : null;
        return oldText === null
          ? {
              name: "Write",
              input: { file_path: str(diff.path) || path, content: str(diff.newText) },
            }
          : {
              name: "Edit",
              input: {
                file_path: str(diff.path) || path,
                old_string: oldText,
                new_string: str(diff.newText),
              },
            };
      }
      if (typeof raw.oldString === "string" || typeof raw.old_string === "string")
        return {
          name: "Edit",
          input: {
            file_path: path,
            old_string: str(raw.oldString) || str(raw.old_string),
            new_string: str(raw.newString) || str(raw.new_string),
          },
        };
      if (typeof raw.content === "string")
        return { name: "Write", input: { file_path: path, content: raw.content } };
      return {
        name: t.kind === "edit" ? "Edit" : t.kind === "delete" ? "Delete" : "Move",
        input: { file_path: path, ...raw },
      };
    case "read":
      return { name: "Read", input: { file_path: path || t.title } };
    case "search":
      return { name: "Grep", input: { pattern: str(raw.pattern) || str(raw.query) || t.title } };
    case "fetch":
      return { name: "WebFetch", input: { url: str(raw.url) || t.title } };
    default:
      return { name: t.title || "Tool", input: raw };
  }
}

function toolText(content: unknown[], rawOutput: unknown): string {
  const parts: string[] = [];
  for (const c of content.map(obj)) {
    if (c.type === "content") {
      const inner = obj(c.content);
      parts.push(inner.type === "text" ? str(inner.text) : `[${str(inner.type)}]`);
    } else if (c.type === "terminal") parts.push("[terminal output]");
  }
  if (!parts.length) {
    const ro = obj(rawOutput);
    if (typeof ro.output === "string") parts.push(ro.output);
    else if (typeof rawOutput === "string") parts.push(rawOutput);
  }
  return truncate(parts.join("\n"));
}

/** tool.call for a tool, once (cards are immutable once persisted). */
export function emitToolCall(state: AcpTurnState, id: string): ProviderOutput[] {
  const t = state.tools.get(id);
  if (!t || t.emitted) return [];
  t.emitted = true;
  const card = toolCard(t);
  return [
    ...flushText(state),
    ev({ type: "tool.call", toolUseId: id, name: card.name, input: card.input }),
  ];
}

/** Translates one `session/update` payload into Rig outputs. */
export function translateAcpUpdate(
  update: unknown,
  state: AcpTurnState,
  warn: (m: string) => void = () => {},
): ProviderOutput[] {
  const u = obj(update);
  const kind = str(u.sessionUpdate);
  switch (kind) {
    case "agent_message_chunk": {
      const c = obj(u.content);
      if (c.type !== "text") return [];
      const out: ProviderOutput[] = [];
      const mid = str(u.messageId) || null;
      if (mid && state.messageId && mid !== state.messageId && state.text)
        out.push(...flushText(state));
      state.messageId = mid ?? state.messageId;
      if (state.thought) {
        // Thinking ends when the answer starts.
        if (state.thought.trim())
          out.push(ev({ type: "reasoning.text", text: state.thought.trim() }));
        state.thought = "";
      }
      state.text += str(c.text);
      if (str(c.text)) out.push({ kind: "delta", text: str(c.text) });
      return out;
    }
    case "agent_thought_chunk": {
      const c = obj(u.content);
      if (c.type !== "text" || !str(c.text)) return [];
      state.thought += str(c.text);
      return [{ kind: "delta", text: str(c.text), reasoning: true }];
    }
    case "tool_call":
    case "tool_call_update": {
      const id = str(u.toolCallId);
      if (!id) return [];
      let t = state.tools.get(id);
      if (!t) {
        t = {
          id,
          kind: "other",
          title: "",
          rawInput: {},
          content: [],
          locations: [],
          emitted: false,
          done: false,
        };
        state.tools.set(id, t);
      }
      if (typeof u.kind === "string") t.kind = u.kind;
      if (typeof u.title === "string" && (!t.title || !t.emitted)) t.title = u.title;
      if (u.rawInput && Object.keys(obj(u.rawInput)).length) t.rawInput = obj(u.rawInput);
      if (Array.isArray(u.content) && u.content.length) t.content = u.content;
      if (Array.isArray(u.locations) && u.locations.length) t.locations = u.locations;
      const status = str(u.status);
      const out: ProviderOutput[] = [];
      // Wait for the input before showing the card (agents often send it in a later update).
      if (status && status !== "pending") out.push(...emitToolCall(state, id));
      if ((status === "completed" || status === "failed") && !t.done) {
        t.done = true;
        out.push(...emitToolCall(state, id));
        const isError = status === "failed";
        const text = toolText(arr(u.content).length ? arr(u.content) : t.content, u.rawOutput);
        out.push(
          ev({
            type: "tool.result",
            toolUseId: id,
            isError,
            content: text || (isError ? "Failed." : ""),
          }),
        );
      }
      return out;
    }
    case "plan": {
      const entries = arr(u.entries).map(obj);
      if (!entries.length) return [];
      const steps = entries.map((e) => ({
        text: str(e.content),
        status:
          str(e.status) === "completed"
            ? ("completed" as const)
            : str(e.status) === "in_progress"
              ? ("in_progress" as const)
              : ("pending" as const),
      }));
      return [...flushText(state), ev({ type: "plan.updated", steps })];
    }
    case "user_message_chunk":
    case "available_commands_update":
    case "current_mode_update":
    case "config_option_update":
    case "usage_update":
    case "session_info_update":
      return [];
    default:
      if (!state.unknown.has(kind)) {
        state.unknown.add(kind);
        warn(`ACP update "${kind || "unknown"}" isn't shown by Rig yet`);
      }
      return [];
  }
}

/** Ends a turn: flushes text, closes tools that never finished, maps the stop reason. */
export function finishAcpTurn(
  stopReason: string,
  state: AcpTurnState,
): { outputs: ProviderOutput[]; completed: Extract<EventBody, { type: "turn.completed" }> } {
  const outputs = flushText(state);
  for (const t of state.tools.values())
    if (!t.done) {
      outputs.push(...emitToolCall(state, t.id));
      outputs.push(
        ev({ type: "tool.result", toolUseId: t.id, isError: true, content: "Did not finish." }),
      );
      t.done = true;
    }
  const messages: Record<string, string> = {
    max_tokens: "The agent hit its output limit before finishing.",
    max_turn_requests: "The agent hit its step limit before finishing.",
    refusal: "The agent declined to continue.",
  };
  const completed: Extract<EventBody, { type: "turn.completed" }> =
    stopReason === "end_turn"
      ? { type: "turn.completed", outcome: "success" }
      : stopReason === "cancelled"
        ? { type: "turn.completed", outcome: "interrupted", message: "Stopped." }
        : {
            type: "turn.completed",
            outcome: "error",
            message:
              messages[stopReason] ?? `The agent stopped (${stopReason || "unknown reason"}).`,
          };
  return { outputs, completed };
}

/** Builds the approval card for `session/request_permission`. */
export function acpApproval(
  params: unknown,
  state: AcpTurnState,
  cwd = "",
): { request: ApprovalRequest; known: boolean } {
  const p = obj(params);
  const tc = obj(p.toolCall);
  const id = str(tc.toolCallId);
  const t = (id && state.tools.get(id)) || undefined;
  const merged = {
    kind: str(tc.kind) || t?.kind || "other",
    title: str(tc.title) || t?.title || "",
    rawInput: Object.keys(obj(tc.rawInput)).length ? obj(tc.rawInput) : (t?.rawInput ?? {}),
    content: arr(tc.content).length ? arr(tc.content) : (t?.content ?? []),
    locations: arr(tc.locations).length ? arr(tc.locations) : (t?.locations ?? []),
  };
  const card = toolCard(merged);
  const approvalKind: ApprovalKind =
    merged.kind === "execute"
      ? "command"
      : ["edit", "delete", "move"].includes(merged.kind)
        ? "file"
        : "other";
  const options: ApprovalOption[] = arr(p.options)
    .map(obj)
    .filter((o) => str(o.optionId))
    .map((o) => ({
      id: str(o.optionId),
      label: str(o.name) || str(o.optionId),
      kind: str(o.kind).startsWith("allow") ? "allow" : "deny",
    }));
  // Agents often use the absolute path as the title; show something readable instead.
  let title = merged.title;
  if (cwd && title.startsWith(`${cwd}/`)) title = title.slice(cwd.length + 1);
  if (approvalKind === "file" && title && !/\s/.test(title))
    title = `${merged.kind === "delete" ? "Delete" : "Edit"} ${title}`;
  return {
    request: {
      toolName: card.name,
      input: card.input,
      kind: approvalKind,
      title: title || undefined,
      options,
    },
    known: !!t,
  };
}

// ---------- Process + sessions ----------

type Sink = { state: AcpTurnState; input: TurnInput; queue: AsyncQueue<ProviderOutput> };

export type AcpSpec = {
  id: ProviderId;
  name: string;
  binaries: string[];
  args: string[];
  /** Extra environment for the agent process. */
  env?: () => NodeJS.ProcessEnv;
  minVersion: string;
  install: string;
  upgrade: string;
  /** Extra sign-in check after the binary is found. */
  signedIn?: () => Promise<boolean | null>;
  signInFix: string;
  /** Turns an agent error into an actionable message. */
  friendlyError?: (message: string) => string;
  listModels?: (bin: string) => Promise<ModelOption[]>;
  capabilities?: ProviderCapabilities;
};

export type AcpOptions = {
  /** Test hook: command to start the agent (skips CLI detection). */
  command?: () => string | null;
  args?: string[];
  log?: (msg: string) => void;
};

class AcpServer {
  private proc: AgentProcess | null = null;
  private peer: JsonRpcPeer | null = null;
  private starting: Promise<JsonRpcPeer> | null = null;
  caps: Json = {};
  readonly sinks = new Map<string, Sink>();
  /** Sessions that live in the current process (no need to resume/load them). */
  readonly loaded = new Set<string>();
  /** Sessions being loaded: their history replay must be ignored. */
  readonly replaying = new Set<string>();

  constructor(
    private spec: AcpSpec,
    private opts: AcpOptions,
  ) {}

  log(msg: string) {
    (this.opts.log ?? ((m: string) => console.log(`[rig:${this.spec.id}] ${m}`)))(msg);
  }

  ensure(): Promise<JsonRpcPeer> {
    if (this.peer && this.proc?.running) return Promise.resolve(this.peer);
    this.starting ??= this.start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async start(): Promise<JsonRpcPeer> {
    const command = (this.opts.command ?? (() => findBinary(this.spec.binaries)))();
    if (!command)
      throw new Error(`${this.spec.name} is not installed. Install it with: ${this.spec.install}`);
    let peer!: JsonRpcPeer;
    const proc = new AgentProcess({
      command,
      args: this.opts.args ?? this.spec.args,
      cwd: homedir(),
      env: { ...process.env, ...this.spec.env?.() },
      onLine: (l) => peer.receive(l),
      onWarning: (w) => this.log(w),
    });
    peer = new JsonRpcPeer({
      send: (l) => proc.write(l),
      jsonrpcField: true,
      defaultTimeoutMs: 120_000,
      onNotification: (method, params) => this.route(method, params),
      onRequest: (method, params) => this.handleRequest(method, params),
      onWarning: (w) => this.log(w),
    });
    void proc.exited.then((exit) => {
      const tail = proc.stderrTail();
      const err = new Error(
        `${this.spec.name} stopped unexpectedly (${exit.signal ?? `exit code ${exit.code}`}).${tail ? `\n${tail}` : ""}`,
      );
      peer.close(err);
      if (this.proc === proc) {
        this.proc = null;
        this.peer = null;
        this.loaded.clear();
        this.replaying.clear();
      }
      for (const s of this.sinks.values()) s.queue.fail(err);
      this.sinks.clear();
    });
    try {
      const init = obj(
        await peer.request(
          "initialize",
          {
            protocolVersion: 1,
            // Rig doesn't proxy files or terminals: agents use their own tools.
            clientCapabilities: {
              fs: { readTextFile: false, writeTextFile: false },
              terminal: false,
            },
            clientInfo: { name: "rig", title: "Rig", version: VERSION },
          },
          60_000,
        ),
      );
      this.caps = obj(init.agentCapabilities);
    } catch (e) {
      await proc.stop(500);
      const tail = proc.stderrTail();
      throw new Error(
        `${this.spec.name} failed to start: ${(e as Error).message}${tail ? `\n${tail}` : ""}`,
      );
    }
    this.proc = proc;
    this.peer = peer;
    return peer;
  }

  private route(method: string, params: unknown) {
    if (method !== "session/update") return;
    const p = obj(params);
    const sid = str(p.sessionId);
    if (this.replaying.has(sid)) return;
    const sink = this.sinks.get(sid);
    if (!sink) return;
    for (const o of translateAcpUpdate(p.update, sink.state, (m) => this.log(m)))
      sink.queue.push(o);
  }

  private async handleRequest(method: string, params: unknown): Promise<unknown> {
    if (method !== "session/request_permission")
      throw new RpcError(-32601, `Rig does not support ${method}`);
    const sink = this.sinks.get(str(obj(params).sessionId));
    if (!sink || sink.input.signal.aborted) return { outcome: { outcome: "cancelled" } };
    const { request } = acpApproval(params, sink.state, sink.input.cwd);
    if (!request.options?.length) return { outcome: { outcome: "cancelled" } };
    // Show the tool card before asking about it.
    const id = str(obj(obj(params).toolCall).toolCallId);
    if (id && !sink.state.tools.has(id))
      sink.state.tools.set(id, {
        id,
        kind: "other",
        title: request.title ?? "",
        rawInput: obj(request.input),
        content: [],
        locations: [],
        emitted: false,
        done: false,
      });
    for (const o of emitToolCall(sink.state, id)) sink.queue.push(o);
    const answer = await sink.input.requestApproval(request, sink.input.signal);
    if (sink.input.signal.aborted) return { outcome: { outcome: "cancelled" } };
    return { outcome: { outcome: "selected", optionId: answer.optionId } };
  }

  async stop() {
    const proc = this.proc;
    this.proc = null;
    this.peer = null;
    this.loaded.clear();
    await proc?.stop();
  }
}

/** Picks the model via the session's config options (newer ACP) or session/set_model (older). */
async function applyModel(
  peer: JsonRpcPeer,
  sessionId: string,
  session: Json,
  model: string,
): Promise<string | null> {
  const option = arr(session.configOptions)
    .map(obj)
    .find((c) => c.id === "model" || c.category === "model");
  if (option) {
    if (str(option.currentValue) === model) return null;
    await peer.request(
      "session/set_config_option",
      { sessionId, configId: str(option.id), value: model },
      30_000,
    );
    return null;
  }
  if (session.models) {
    await peer.request("session/set_model", { sessionId, modelId: model }, 30_000);
    return null;
  }
  return "This agent doesn't let Rig choose the model, so it used its default.";
}

const currentModel = (session: Json): string | null => {
  const option = arr(session.configOptions)
    .map(obj)
    .find((c) => c.id === "model" || c.category === "model");
  return str(option?.currentValue) || str(obj(session.models).currentModelId) || null;
};

export function createAcpProvider(spec: AcpSpec, opts: AcpOptions = {}): ProviderAdapter {
  const server = new AcpServer(spec, opts);
  const baseDetect = cliDetector({
    names: spec.binaries,
    minVersion: spec.minVersion,
    install: spec.install,
    upgrade: spec.upgrade,
    signedIn: spec.signedIn ? () => spec.signedIn?.() ?? Promise.resolve(null) : undefined,
    signInFix: spec.signInFix,
  });
  const friendly = (m: string) => spec.friendlyError?.(m) ?? m;

  return {
    id: spec.id,
    name: spec.name,
    capabilities: spec.capabilities ?? { approvals: "per-tool", resume: true },

    async detect(): Promise<Detection> {
      if (opts.command)
        return {
          ok: true,
          installed: true,
          version: "test",
          signedIn: null,
          detail: null,
          fix: null,
        };
      return baseDetect();
    },

    async listModels() {
      const bin = opts.command ? null : findBinary(spec.binaries);
      if (!bin || !spec.listModels) return [];
      return spec.listModels(bin).catch(() => []);
    },

    async *runTurn(input: TurnInput): AsyncGenerator<ProviderOutput> {
      const peer = await server.ensure();
      const sessionParams = { cwd: input.cwd, mcpServers: [] };
      const sessionCaps = obj(server.caps.sessionCapabilities);

      let sessionId = input.sessionId;
      let session: Json = {};
      let isNew = false;
      if (sessionId && !server.loaded.has(sessionId)) {
        try {
          if (sessionCaps.resume)
            session = obj(await peer.request("session/resume", { sessionId, ...sessionParams }));
          else if (server.caps.loadSession) {
            server.replaying.add(sessionId);
            try {
              session = obj(await peer.request("session/load", { sessionId, ...sessionParams }));
            } finally {
              server.replaying.delete(sessionId);
            }
          } else throw new RpcError(-32601, "this agent can't reopen sessions");
          server.loaded.add(sessionId);
        } catch (e) {
          if (!(e instanceof RpcError)) throw e;
          yield ev({
            type: "notice",
            level: "warning",
            text: `The previous ${spec.name} session couldn't be reopened (${e.message}), so this message starts a new one. Earlier context isn't available to the agent.`,
          });
          sessionId = null;
        }
      }
      if (!sessionId) {
        try {
          session = obj(await peer.request("session/new", sessionParams));
        } catch (e) {
          throw new Error(friendly((e as Error).message));
        }
        sessionId = str(session.sessionId);
        if (!sessionId) throw new Error(`${spec.name} did not return a session id`);
        server.loaded.add(sessionId);
        isNew = true;
      }

      if (input.model) {
        try {
          const note = await applyModel(peer, sessionId, session, input.model);
          if (note) yield ev({ type: "notice", level: "warning", text: note });
        } catch (e) {
          yield ev({
            type: "notice",
            level: "warning",
            text: `Couldn't switch to model "${input.model}" (${(e as Error).message}). Using the agent's current model.`,
          });
        }
      }
      if (isNew || sessionId !== input.sessionId)
        yield {
          kind: "session",
          sessionId,
          model: input.model || currentModel(session) || spec.id,
        };

      if (input.signal.aborted) return;
      if (server.sinks.has(sessionId))
        throw new Error(`This ${spec.name} session is already running a turn`);
      const sink: Sink = { state: newAcpTurnState(), input, queue: new AsyncQueue() };
      server.sinks.set(sessionId, sink);
      const sid = sessionId;
      const onAbort = () => {
        peer.notify("session/cancel", { sessionId: sid });
        // If the agent never answers the cancel, end the turn ourselves.
        setTimeout(() => sink.queue.end(), 5_000);
      };
      input.signal.addEventListener("abort", onAbort, { once: true });

      let completion: Extract<EventBody, { type: "turn.completed" }> | null = null;
      const prompt = peer
        .request(
          "session/prompt",
          { sessionId: sid, prompt: [{ type: "text", text: promptWithImagePaths(input) }] },
          0,
        )
        .then((r) => {
          const done = finishAcpTurn(str(obj(r).stopReason), sink.state);
          for (const o of done.outputs) sink.queue.push(o);
          completion = done.completed;
          sink.queue.end();
        })
        .catch((e: Error) => sink.queue.fail(new Error(friendly(e.message))));

      try {
        for await (const out of sink.queue) yield out;
        if (completion) yield ev(completion);
      } finally {
        input.signal.removeEventListener("abort", onAbort);
        if (server.sinks.get(sid) === sink) server.sinks.delete(sid);
        void prompt;
      }
    },

    shutdown: () => server.stop(),
  };
}

// ---------- Gemini CLI ----------

function geminiSignedIn(): Promise<boolean | null> {
  const env = process.env;
  if (
    env.GEMINI_API_KEY ||
    env.GOOGLE_API_KEY ||
    env.GOOGLE_GENAI_USE_VERTEXAI ||
    env.GOOGLE_GENAI_USE_GCA
  )
    return Promise.resolve(true);
  const dir = join(homedir(), ".gemini");
  if (existsSync(join(dir, "oauth_creds.json")) || existsSync(join(dir, "google_accounts.json")))
    return Promise.resolve(true);
  return Promise.resolve(false);
}

export const geminiSpec: AcpSpec = {
  id: "gemini",
  name: "Gemini CLI",
  binaries: ["gemini"],
  args: ["--acp"],
  minVersion: "0.73.0",
  install: "npm install -g @google/gemini-cli",
  upgrade: "npm install -g @google/gemini-cli@latest",
  signedIn: geminiSignedIn,
  signInFix: "gemini",
  friendlyError: (m) =>
    /api key|auth|credential|login/i.test(m)
      ? `Gemini CLI is not signed in. Run \`gemini\` in Terminal once and choose a sign-in method, or set GEMINI_API_KEY.\n\n${m}`
      : m,
};

// ---------- OpenCode ----------

export const opencodeSpec: AcpSpec = {
  id: "opencode",
  name: "OpenCode",
  binaries: ["opencode"],
  args: ["acp"],
  // Make OpenCode ask before edits, commands and web requests, like Rig's other agents.
  // Auto-approve threads answer these prompts automatically.
  env: () => {
    // Merge with any inline config the user already sets.
    let existing: Json = {};
    try {
      existing = obj(JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? "{}"));
    } catch {}
    const permission = { ...obj(existing.permission), edit: "ask", bash: "ask", webfetch: "ask" };
    return { OPENCODE_CONFIG_CONTENT: JSON.stringify({ ...existing, permission }) };
  },
  minVersion: "1.19.0",
  install: "npm install -g opencode-ai",
  upgrade: "npm install -g opencode-ai@latest",
  signInFix: "opencode auth login",
  friendlyError: (m) =>
    /auth|api key|unauthori[sz]ed|401/i.test(m)
      ? `OpenCode couldn't reach its model provider. Run \`opencode auth login\` in Terminal, then try again.\n\n${m}`
      : m,
  listModels: async (bin) => {
    const r = await runQuick(bin, ["models"], 20_000);
    if (!r.ok) return [];
    return r.stdout
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^[\w.-]+\/[\w.:/-]+$/.test(l))
      .map((id) => ({ id, label: id }));
  },
};

export const geminiProvider = createAcpProvider(geminiSpec);
export const opencodeProvider = createAcpProvider(opencodeSpec);
