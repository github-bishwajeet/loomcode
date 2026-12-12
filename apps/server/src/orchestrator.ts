import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import type { Command, EventBody, ServerMessage, Thread } from "@loomcode/contracts";
import type { ApprovalDecision, ProviderAdapter } from "./providers/types.js";
import { DEFAULT_TITLE, type Store } from "./store.js";

type RunningTurn = {
  abort: AbortController;
  approvals: Map<string, (d: ApprovalDecision) => void>;
  done: Promise<void>;
};

export class UserError extends Error {}

export class Orchestrator {
  private running = new Map<string, RunningTurn>();

  constructor(
    private store: Store,
    private provider: ProviderAdapter,
    private broadcast: (msg: ServerMessage) => void,
  ) {}

  /** Repairs state left behind by a crash or restart. Call once on boot. */
  recover() {
    for (const t of this.store.listThreads()) {
      if (t.status !== "running") continue;
      for (const approvalId of this.store.unresolvedApprovals(t.id))
        this.store.appendEvent(t.id, { type: "approval.resolved", approvalId, decision: "deny" });
      this.store.appendEvent(t.id, {
        type: "turn.completed",
        outcome: "interrupted",
        message: "Loom was restarted while this turn was running.",
      });
      this.store.updateThread(t.id, { status: "idle" });
    }
  }

  async handle(cmd: Command): Promise<unknown> {
    switch (cmd.type) {
      case "project.add":
        return this.addProject(cmd.path);
      case "project.remove": {
        for (const t of this.store.listThreads().filter((t) => t.projectId === cmd.projectId))
          await this.deleteThread(t.id);
        this.store.removeProject(cmd.projectId);
        this.broadcast({ type: "project.removed", projectId: cmd.projectId });
        return;
      }
      case "thread.create": {
        if (!this.store.getProject(cmd.projectId)) throw new UserError("Project not found");
        const thread = this.store.createThread(cmd.projectId);
        this.broadcast({ type: "thread.upserted", thread });
        return thread;
      }
      case "thread.delete":
        return this.deleteThread(cmd.threadId);
      case "thread.rename":
        this.requireThread(cmd.threadId);
        return this.emitThread(this.store.updateThread(cmd.threadId, { title: cmd.title.trim() }));
      case "thread.setMode":
        this.requireThread(cmd.threadId);
        return this.emitThread(this.store.updateThread(cmd.threadId, { mode: cmd.mode }));
      case "thread.history":
        this.requireThread(cmd.threadId);
        return this.store.eventsAfter(cmd.threadId, cmd.afterSeq);
      case "turn.send":
        return this.sendTurn(cmd.threadId, cmd.text);
      case "turn.interrupt":
        this.running.get(cmd.threadId)?.abort.abort();
        return;
      case "approval.respond": {
        const resolveFn = this.running.get(cmd.threadId)?.approvals.get(cmd.approvalId);
        if (!resolveFn) throw new UserError("This approval is no longer pending");
        resolveFn(cmd.decision);
        return;
      }
    }
  }

  isRunning(threadId: string) {
    return this.running.has(threadId);
  }

  /** Aborts every running turn and waits for them to settle. */
  async shutdown() {
    const turns = [...this.running.values()];
    for (const t of turns) t.abort.abort();
    await Promise.allSettled(turns.map((t) => t.done));
  }

  // ---------- internals ----------

  private addProject(rawPath: string) {
    let path = resolve(rawPath.trim().replace(/^~(?=$|\/)/, homedir()));
    let isDir = false;
    try {
      isDir = statSync(path).isDirectory();
    } catch {}
    if (!isDir) throw new UserError(`Folder not found: ${path}`);
    // Use the real path (e.g. /tmp → /private/tmp on macOS) so it matches the paths the agent reports.
    path = realpathSync(path);
    const existing = this.store.findProjectByPath(path);
    if (existing) return existing;
    const project = this.store.addProject(basename(path) || path, path);
    this.broadcast({ type: "project.upserted", project });
    return project;
  }

  private async deleteThread(threadId: string) {
    const run = this.running.get(threadId);
    if (run) {
      run.abort.abort();
      await run.done;
    }
    this.store.deleteThread(threadId);
    this.broadcast({ type: "thread.removed", threadId });
  }

  private requireThread(id: string): Thread {
    const t = this.store.getThread(id);
    if (!t) throw new UserError("Thread not found");
    return t;
  }

  private emitThread(thread: Thread) {
    this.broadcast({ type: "thread.upserted", thread });
    return thread;
  }

  private append(threadId: string, body: EventBody) {
    const event = this.store.appendEvent(threadId, body);
    this.broadcast({ type: "event", event });
    return event;
  }

  private sendTurn(threadId: string, text: string) {
    const thread = this.requireThread(threadId);
    const project = this.store.getProject(thread.projectId);
    if (!project) throw new UserError("Project not found");
    if (this.running.has(threadId)) throw new UserError("A turn is already running in this thread");

    this.append(threadId, { type: "user.message", text });
    this.append(threadId, { type: "turn.started" });
    const title =
      thread.title === DEFAULT_TITLE
        ? text.trim().split("\n")[0]?.slice(0, 60) || DEFAULT_TITLE
        : thread.title;
    this.emitThread(this.store.updateThread(threadId, { status: "running", title }));

    const abort = new AbortController();
    const approvals = new Map<string, (d: ApprovalDecision) => void>();
    const turn: RunningTurn = { abort, approvals, done: Promise.resolve() };
    this.running.set(threadId, turn);
    turn.done = this.runTurn(threadId, project.path, text, thread.sessionId, turn);
  }

  private async runTurn(
    threadId: string,
    cwd: string,
    prompt: string,
    sessionId: string | null,
    turn: RunningTurn,
  ) {
    // The final event is held back until the thread is idle again, so a client that
    // reacts to turn.completed can immediately send the next message.
    let completion: Extract<EventBody, { type: "turn.completed" }> | null = null;
    const requestApproval = (toolName: string, input: unknown, signal: AbortSignal) => {
      if (this.store.getThread(threadId)?.mode === "auto")
        return Promise.resolve<ApprovalDecision>("allow");
      const approvalId = randomUUID();
      this.append(threadId, { type: "approval.requested", approvalId, toolName, input });
      return new Promise<ApprovalDecision>((resolveFn) => {
        const settle = (decision: ApprovalDecision) => {
          if (!turn.approvals.delete(approvalId)) return;
          this.append(threadId, { type: "approval.resolved", approvalId, decision });
          resolveFn(decision);
        };
        turn.approvals.set(approvalId, settle);
        const onAbort = () => settle("deny");
        signal.addEventListener("abort", onAbort, { once: true });
        turn.abort.signal.addEventListener("abort", onAbort, { once: true });
      });
    };

    try {
      for await (const out of this.provider.runTurn({
        cwd,
        prompt,
        sessionId,
        signal: turn.abort.signal,
        requestApproval,
      })) {
        if (out.kind === "delta") this.broadcast({ type: "delta", threadId, text: out.text });
        else if (out.kind === "session") {
          const current = this.store.getThread(threadId);
          if (current && current.sessionId !== out.sessionId) {
            this.store.updateThread(threadId, { sessionId: out.sessionId });
            this.append(threadId, {
              type: "session.init",
              sessionId: out.sessionId,
              model: out.model,
            });
          }
        } else {
          if (out.body.type === "turn.completed") {
            if (!turn.abort.signal.aborted) completion = out.body;
            continue;
          }
          this.append(threadId, out.body);
        }
      }
    } catch (err) {
      if (!turn.abort.signal.aborted)
        completion = {
          type: "turn.completed",
          outcome: "error",
          message: err instanceof Error ? err.message : String(err),
        };
    } finally {
      for (const settle of [...turn.approvals.values()]) settle("deny");
      completion ??= turn.abort.signal.aborted
        ? { type: "turn.completed", outcome: "interrupted", message: "Stopped by user." }
        : {
            type: "turn.completed",
            outcome: "error",
            message: "The agent ended without a result.",
          };
      this.running.delete(threadId);
      if (this.store.getThread(threadId)) {
        this.emitThread(this.store.updateThread(threadId, { status: "idle" }));
        this.append(threadId, completion);
      }
    }
  }
}
