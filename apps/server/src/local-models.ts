/**
 * Local models through Ollama: a short, hand-picked catalog of open models from well-known labs,
 * downloaded from Ollama's registry (every layer is checked against its sha256 digest), and offered
 * to OpenCode as a free, offline provider.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, statfsSync } from "node:fs";
import { homedir, totalmem } from "node:os";
import type {
  LocalCatalogModel,
  LocalInstalledModel,
  LocalModelsStatus,
  ServerMessage,
} from "@rigcode/contracts";
import { findBinary } from "./agents/detect.js";

const GB = 1024 ** 3;

/**
 * Only open-weight models from established labs, published in Ollama's official library, with
 * tool calling (OpenCode needs it to edit files and run commands). Sizes are Ollama's Q4 builds.
 */
const CATALOG: Omit<LocalCatalogModel, "recommended">[] = [
  {
    id: "qwen3:4b",
    name: "Qwen3 4B",
    maker: "Alibaba",
    blurb: "Small and quick. Fine for questions and small edits on 8 GB Macs.",
    sizeBytes: 2.5 * GB,
    memoryBytes: 5 * GB,
    license: "Apache 2.0",
    url: "https://ollama.com/library/qwen3",
  },
  {
    id: "qwen3:8b",
    name: "Qwen3 8B",
    maker: "Alibaba",
    blurb: "Best all round pick for 16 GB. Reasons well and calls tools reliably.",
    sizeBytes: 5.2 * GB,
    memoryBytes: 9 * GB,
    license: "Apache 2.0",
    url: "https://ollama.com/library/qwen3",
  },
  {
    id: "qwen2.5-coder:7b",
    name: "Qwen2.5 Coder 7B",
    maker: "Alibaba",
    blurb: "Trained for code. Good at writing and explaining functions.",
    sizeBytes: 4.7 * GB,
    memoryBytes: 8 * GB,
    license: "Apache 2.0",
    url: "https://ollama.com/library/qwen2.5-coder",
  },
  {
    id: "llama3.1:8b",
    name: "Llama 3.1 8B",
    maker: "Meta",
    blurb: "Solid general assistant with a long context window.",
    sizeBytes: 4.9 * GB,
    memoryBytes: 8 * GB,
    license: "Llama 3.1 Community",
    url: "https://ollama.com/library/llama3.1",
  },
  {
    id: "qwen3:14b",
    name: "Qwen3 14B",
    maker: "Alibaba",
    blurb: "Noticeably smarter than 8B. Wants 24 GB or more.",
    sizeBytes: 9.3 * GB,
    memoryBytes: 16 * GB,
    license: "Apache 2.0",
    url: "https://ollama.com/library/qwen3",
  },
  {
    id: "qwen2.5-coder:14b",
    name: "Qwen2.5 Coder 14B",
    maker: "Alibaba",
    blurb: "Stronger coding model for 24 GB Macs.",
    sizeBytes: 9.0 * GB,
    memoryBytes: 16 * GB,
    license: "Apache 2.0",
    url: "https://ollama.com/library/qwen2.5-coder",
  },
  {
    id: "gpt-oss:20b",
    name: "gpt-oss 20B",
    maker: "OpenAI",
    blurb: "OpenAI's open model. Strong reasoning; tight on 16 GB.",
    sizeBytes: 14 * GB,
    memoryBytes: 16 * GB,
    license: "Apache 2.0",
    url: "https://ollama.com/library/gpt-oss",
  },
  {
    id: "devstral:24b",
    name: "Devstral 24B",
    maker: "Mistral AI",
    blurb: "Built for coding agents that edit real projects. 32 GB recommended.",
    sizeBytes: 14 * GB,
    memoryBytes: 24 * GB,
    license: "Apache 2.0",
    url: "https://ollama.com/library/devstral",
  },
  {
    id: "qwen3-coder:30b",
    name: "Qwen3 Coder 30B",
    maker: "Alibaba",
    blurb: "The strongest local coding model here. Needs 32 GB or more.",
    sizeBytes: 19 * GB,
    memoryBytes: 24 * GB,
    license: "Apache 2.0",
    url: "https://ollama.com/library/qwen3-coder",
  },
];

/** Best pick per memory size, most capable first. */
const PICKS = ["qwen3-coder:30b", "qwen2.5-coder:14b", "qwen3:8b", "qwen3:4b"];

export function catalog(memory = totalmem()): LocalCatalogModel[] {
  const pick = PICKS.find((id) => {
    const m = CATALOG.find((c) => c.id === id);
    // Leave room for the system and the apps already open.
    return m && m.memoryBytes <= memory * 0.75;
  });
  return CATALOG.map((m) => ({ ...m, recommended: m.id === pick }));
}

export const isCatalogModel = (id: string) => CATALOG.some((m) => m.id === id);

/** Base URL of the Ollama API, honoring OLLAMA_HOST. */
export function ollamaBase(env = process.env): string {
  let host = (env.OLLAMA_HOST ?? "").trim();
  if (!host) return "http://127.0.0.1:11434";
  if (!/^https?:\/\//.test(host)) host = `http://${host}`;
  try {
    const u = new URL(host);
    if (u.hostname === "0.0.0.0" || u.hostname === "::") u.hostname = "127.0.0.1";
    if (!u.port) u.port = "11434";
    return u.origin;
  } catch {
    return "http://127.0.0.1:11434";
  }
}

const MAC_APP_BIN = "/Applications/Ollama.app/Contents/Resources/ollama";

export function ollamaBinary(): string | null {
  return (
    findBinary(["ollama"]) ??
    (process.platform === "darwin" && existsSync(MAC_APP_BIN) ? MAC_APP_BIN : null)
  );
}

async function api(path: string, init: RequestInit & { timeoutMs?: number } = {}) {
  const { timeoutMs = 4000, ...rest } = init;
  return fetch(ollamaBase() + path, {
    ...rest,
    signal: rest.signal ?? AbortSignal.timeout(timeoutMs),
    headers: { "content-type": "application/json", ...rest.headers },
  });
}

async function apiJson(path: string, timeoutMs = 2500): Promise<Record<string, unknown> | null> {
  try {
    const r = await api(path, { timeoutMs });
    return r.ok ? ((await r.json()) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Installed model names from the last successful listing, for OpenCode's config. */
let knownInstalled: string[] = [];

export async function installedModels(): Promise<LocalInstalledModel[] | null> {
  const [tags, ps] = await Promise.all([apiJson("/api/tags"), apiJson("/api/ps")]);
  if (!tags) return null;
  const loaded = new Map<string, number>();
  for (const m of (ps?.models as { name?: string; size?: number }[] | undefined) ?? [])
    if (m.name) loaded.set(m.name, m.size ?? 0);
  const list = ((tags.models as { name?: string; size?: number }[] | undefined) ?? [])
    .filter((m): m is { name: string; size?: number } => typeof m.name === "string")
    .map((m) => ({
      id: m.name.replace(/:latest$/, ""),
      sizeBytes: m.size ?? 0,
      loadedBytes: loaded.get(m.name) ?? null,
      inCatalog: isCatalogModel(m.name),
    }));
  knownInstalled = list.map((m) => m.id);
  return list;
}

/** Loaded models only (for Activity's suggestions). */
export async function loadedModels(): Promise<{ id: string; bytes: number }[]> {
  const ps = await apiJson("/api/ps", 1200);
  return ((ps?.models as { name?: string; size?: number }[] | undefined) ?? [])
    .filter((m): m is { name: string; size?: number } => typeof m.name === "string")
    .map((m) => ({ id: m.name.replace(/:latest$/, ""), bytes: m.size ?? 0 }));
}

function brewPath(): string | null {
  for (const p of ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]) if (existsSync(p)) return p;
  return null;
}

function installPlan(): { command: string; argv: string[] } | null {
  if (process.platform === "darwin") {
    const brew = brewPath();
    return brew ? { command: "brew install ollama", argv: [brew, "install", "ollama"] } : null;
  }
  if (process.platform === "win32")
    return {
      command: "winget install --id Ollama.Ollama -e",
      argv: [
        "winget",
        "install",
        "--id",
        "Ollama.Ollama",
        "-e",
        "--accept-source-agreements",
        "--accept-package-agreements",
      ],
    };
  return null;
}

const DOWNLOAD_URL = "https://ollama.com/download";

function disk(): { freeBytes: number; totalBytes: number } {
  try {
    const s = statfsSync(homedir());
    return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
  } catch {
    return { freeBytes: 0, totalBytes: 0 };
  }
}

let served: ChildProcess | null = null;
let starting: Promise<boolean> | null = null;

/** Starts Ollama when it's installed but not serving. Concurrent callers share one start. */
export function ensureOllama(): Promise<boolean> {
  starting ??= startOllama().finally(() => {
    starting = null;
  });
  return starting;
}

async function startOllama(): Promise<boolean> {
  if (await apiJson("/api/version", 1000)) return true;
  const bin = ollamaBinary();
  if (!bin) return false;
  if (process.platform === "darwin" && bin === MAC_APP_BIN) {
    spawn("open", ["-g", "-a", "Ollama"], { stdio: "ignore" }).on("error", () => {});
  } else if (!served || served.exitCode !== null) {
    // Coding agents send long prompts; Ollama's 4k default context cuts them off.
    const ctx = totalmem() >= 32 * GB ? "32768" : "16384";
    served = spawn(bin, ["serve"], {
      env: { OLLAMA_CONTEXT_LENGTH: ctx, ...process.env },
      stdio: "ignore",
    });
    served.on("error", () => {});
  }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (await apiJson("/api/version", 800)) return true;
  }
  return false;
}

function stopOllama() {
  if (served && served.exitCode === null) served.kill();
}

type Pull = { abort: AbortController; completed: number; total: number; status: string };

export class LocalModels {
  private pulls = new Map<string, Pull>();

  constructor(
    private broadcast: (msg: ServerMessage) => void,
    /** Called after models are added or removed, so agent model lists refresh. */
    private onChange: () => void = () => {},
  ) {}

  async status(): Promise<LocalModelsStatus> {
    const bin = ollamaBinary();
    const version =
      (await apiJson("/api/version", 1500)) ??
      (bin && (await ensureOllama()) ? await apiJson("/api/version", 1500) : null);
    const installed = (version ? await installedModels() : null) ?? [];
    const plan = installPlan();
    return {
      runtime: {
        installed: Boolean(bin) || Boolean(version),
        running: Boolean(version),
        version: typeof version?.version === "string" ? version.version : null,
        installCommand: plan?.command ?? null,
        downloadUrl: DOWNLOAD_URL,
      },
      catalog: catalog(),
      installed,
      pulling: [...this.pulls].map(([id, p]) => ({
        id,
        completed: p.completed,
        total: p.total,
        status: p.status,
      })),
      disk: { ...disk(), modelsBytes: installed.reduce((n, m) => n + m.sizeBytes, 0) },
      memoryBytes: totalmem(),
      agents: { opencode: Boolean(findBinary(["opencode"])) },
    };
  }

  /** Runs the platform installer, streaming its output as `local.progress` for "runtime". */
  async installRuntime(): Promise<void> {
    const plan = installPlan();
    if (!plan) throw new Error(`Download Ollama from ${DOWNLOAD_URL}, then come back.`);
    const [cmd, ...args] = plan.argv as [string, ...string[]];
    const send = (status: "running" | "done" | "error", line?: string, error?: string) =>
      this.broadcast({
        type: "local.progress",
        model: "runtime",
        status,
        completed: 0,
        total: 0,
        line,
        error,
      });
    send("running", plan.command);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(cmd, args, {
        env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: "1", NONINTERACTIVE: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let tail = "";
      const onData = (b: Buffer) => {
        const text = b.toString();
        tail = (tail + text).slice(-2000);
        const line = text.trim().split("\n").pop();
        if (line) send("running", line.slice(0, 200));
      };
      child.stdout?.on("data", onData);
      child.stderr?.on("data", onData);
      child.on("error", (e) => {
        send("error", undefined, e.message);
        reject(e);
      });
      child.on("close", (code) => {
        if (code === 0) {
          send("done");
          resolve();
        } else {
          const msg = `${plan.command} failed.\n${tail.trim().split("\n").slice(-6).join("\n")}`;
          send("error", undefined, msg);
          reject(new Error(msg));
        }
      });
    });
    await this.ensureRunning();
  }

  ensureRunning(): Promise<boolean> {
    return ensureOllama();
  }

  /** Stops the `ollama serve` Rig started (not a separately installed Ollama app). */
  stop() {
    stopOllama();
    for (const p of this.pulls.values()) p.abort.abort();
  }

  async pull(model: string): Promise<void> {
    const entry = CATALOG.find((m) => m.id === model);
    if (!entry) throw new Error("Rig only installs models from its list.");
    if (this.pulls.has(model)) return;
    const free = disk().freeBytes;
    if (free && free < entry.sizeBytes * 1.1)
      throw new Error(
        `Not enough disk space: ${model} needs about ${(entry.sizeBytes / GB).toFixed(1)} GB and ${(free / GB).toFixed(1)} GB is free.`,
      );
    if (!(await this.ensureRunning())) throw new Error("Ollama isn't running. Install it first.");

    const pull: Pull = {
      abort: new AbortController(),
      completed: 0,
      total: entry.sizeBytes,
      status: "Starting",
    };
    this.pulls.set(model, pull);
    let last = 0;
    const send = (
      status: "running" | "done" | "error" | "cancelled",
      error?: string,
      force = false,
    ) => {
      const now = Date.now();
      if (!force && now - last < 250) return;
      last = now;
      this.broadcast({
        type: "local.progress",
        model,
        status,
        completed: pull.completed,
        total: pull.total,
        line: pull.status,
        error,
      });
    };
    send("running", undefined, true);

    // Runs in the background; the UI follows `local.progress`.
    void (async () => {
      try {
        const res = await fetch(`${ollamaBase()}/api/pull`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model, stream: true }),
          signal: pull.abort.signal,
        });
        if (!res.ok || !res.body) throw new Error(`Ollama refused the download (${res.status}).`);
        const layers = new Map<string, { total: number; completed: number }>();
        const decoder = new TextDecoder();
        let buf = "";
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          buf += decoder.decode(chunk, { stream: true });
          let nl = buf.indexOf("\n");
          while (nl >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            nl = buf.indexOf("\n");
            if (!line) continue;
            const ev = JSON.parse(line) as {
              status?: string;
              digest?: string;
              total?: number;
              completed?: number;
              error?: string;
            };
            if (ev.error) throw new Error(ev.error);
            if (ev.digest && ev.total)
              layers.set(ev.digest, { total: ev.total, completed: ev.completed ?? 0 });
            let total = 0;
            let completed = 0;
            for (const l of layers.values()) {
              total += l.total;
              completed += l.completed;
            }
            if (total) {
              pull.total = Math.max(total, 1);
              pull.completed = completed;
            }
            pull.status = ev.digest ? "Downloading" : (ev.status ?? pull.status);
            send("running");
          }
        }
        pull.completed = pull.total;
        pull.status = "Installed";
        this.pulls.delete(model);
        await installedModels();
        send("done", undefined, true);
        this.onChange();
      } catch (e) {
        this.pulls.delete(model);
        if (pull.abort.signal.aborted) {
          pull.status = "Cancelled";
          send("cancelled", undefined, true);
        } else send("error", (e as Error).message, true);
      }
    })();
  }

  onChangeNow() {
    this.onChange();
  }

  cancel(model: string) {
    this.pulls.get(model)?.abort.abort();
  }

  async remove(model: string): Promise<void> {
    if (!(await this.ensureRunning())) throw new Error("Ollama isn't running.");
    const r = await api("/api/delete", {
      method: "DELETE",
      body: JSON.stringify({ model, name: model }),
      timeoutMs: 30_000,
    });
    if (!r.ok && r.status !== 404) throw new Error(`Couldn't remove ${model} (${r.status}).`);
    await installedModels();
    this.onChange();
  }

  async unload(model: string): Promise<void> {
    await api("/api/generate", {
      method: "POST",
      body: JSON.stringify({ model, keep_alive: 0 }),
      timeoutMs: 15_000,
    }).catch(() => {});
  }
}

/**
 * OpenCode provider block for Ollama, merged into OPENCODE_CONFIG_CONTENT. Lists the catalog and
 * anything already installed, so a model downloaded later works without restarting OpenCode.
 */
export function opencodeOllamaProvider(): Record<string, unknown> | null {
  if (!ollamaBinary() && knownInstalled.length === 0) return null;
  const ids = [...new Set([...CATALOG.map((m) => m.id), ...knownInstalled])];
  return {
    npm: "@ai-sdk/openai-compatible",
    name: "Ollama (local)",
    options: { baseURL: `${ollamaBase()}/v1` },
    models: Object.fromEntries(
      ids.map((id) => [id, { name: CATALOG.find((m) => m.id === id)?.name ?? id, tools: true }]),
    ),
  };
}

/** Installed local models as OpenCode model ids (`ollama/<name>`). */
export async function opencodeLocalModels(): Promise<{ id: string; label: string }[]> {
  if (!ollamaBinary()) return [];
  await ensureOllama();
  const list = await installedModels();
  return (list ?? []).map((m) => ({
    id: `ollama/${m.id}`,
    label: `${CATALOG.find((c) => c.id === m.id)?.name ?? m.id} (local)`,
  }));
}

export const _test = { CATALOG, PICKS };
