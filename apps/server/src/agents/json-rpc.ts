/**
 * Minimal JSON-RPC 2.0 peer over newline-delimited JSON, transport-agnostic.
 * Handles requests in both directions: agents (Codex, ACP) send approval requests to us.
 */

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

export const METHOD_NOT_FOUND = -32601;
export const INTERNAL_ERROR = -32603;

type Id = number | string;
type Pending = {
  method: string;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer?: NodeJS.Timeout;
};

export type RequestHandler = (method: string, params: unknown) => Promise<unknown> | unknown;
export type NotificationHandler = (method: string, params: unknown) => void;

export type JsonRpcPeerOptions = {
  send: (line: string) => boolean;
  onRequest?: RequestHandler;
  onNotification?: NotificationHandler;
  /** Malformed or unexpected input. Never throws. */
  onWarning?: (message: string) => void;
  /** Include `"jsonrpc": "2.0"` in outgoing messages (ACP needs it; Codex omits it). */
  jsonrpcField?: boolean;
  defaultTimeoutMs?: number;
};

export class JsonRpcPeer {
  private nextId = 1;
  private pending = new Map<Id, Pending>();
  private closedError: Error | null = null;

  constructor(private opts: JsonRpcPeerOptions) {}

  request<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    if (this.closedError) return Promise.reject(this.closedError);
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { method, resolve: resolve as (v: unknown) => void, reject };
      const ms = timeoutMs ?? this.opts.defaultTimeoutMs;
      if (ms)
        entry.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(
            new RpcError(INTERNAL_ERROR, `${method} timed out after ${Math.round(ms / 1000)}s`),
          );
        }, ms);
      this.pending.set(id, entry);
      if (!this.write({ id, method, params })) {
        this.settle(id)?.reject(new Error(`Agent is not running (could not send ${method})`));
      }
    });
  }

  notify(method: string, params?: unknown) {
    this.write({ method, params });
  }

  /** Feed one line of agent output. */
  receive(line: string) {
    let msg: Record<string, unknown>;
    try {
      const parsed = JSON.parse(line);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      msg = parsed;
    } catch {
      this.opts.onWarning?.(`Ignored non-JSON output: ${line.slice(0, 200)}`);
      return;
    }
    const hasId = typeof msg.id === "number" || typeof msg.id === "string";
    const method = typeof msg.method === "string" ? msg.method : null;

    if (method && hasId) return void this.handleRequest(msg.id as Id, method, msg.params);
    if (method) {
      try {
        this.opts.onNotification?.(method, msg.params);
      } catch (e) {
        this.opts.onWarning?.(`Notification handler failed for ${method}: ${String(e)}`);
      }
      return;
    }
    if (hasId) {
      const p = this.settle(msg.id as Id);
      if (!p) return this.opts.onWarning?.(`Response for unknown request id ${String(msg.id)}`);
      if (msg.error && typeof msg.error === "object") {
        const e = msg.error as { code?: number; message?: string; data?: unknown };
        p.reject(new RpcError(e.code ?? INTERNAL_ERROR, e.message ?? `${p.method} failed`, e.data));
      } else p.resolve(msg.result);
      return;
    }
    this.opts.onWarning?.(`Ignored unrecognised message: ${line.slice(0, 200)}`);
  }

  /** Rejects everything in flight. Call when the transport dies. */
  close(reason: Error) {
    this.closedError = reason;
    for (const id of [...this.pending.keys()]) this.settle(id)?.reject(reason);
  }

  get pendingCount() {
    return this.pending.size;
  }

  private settle(id: Id) {
    const p = this.pending.get(id);
    if (!p) return undefined;
    this.pending.delete(id);
    if (p.timer) clearTimeout(p.timer);
    return p;
  }

  private async handleRequest(id: Id, method: string, params: unknown) {
    try {
      if (!this.opts.onRequest) throw new RpcError(METHOD_NOT_FOUND, `Unsupported: ${method}`);
      const result = await this.opts.onRequest(method, params);
      this.write({ id, result: result ?? null });
    } catch (e) {
      const err =
        e instanceof RpcError
          ? e
          : new RpcError(INTERNAL_ERROR, (e as Error)?.message ?? String(e));
      this.write({ id, error: { code: err.code, message: err.message, data: err.data } });
    }
  }

  private write(msg: Record<string, unknown>) {
    if (this.closedError) return false;
    const out = this.opts.jsonrpcField ? { jsonrpc: "2.0", ...msg } : msg;
    return this.opts.send(JSON.stringify(out));
  }
}
