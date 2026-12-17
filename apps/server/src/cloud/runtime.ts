/**
 * Rig running as the cloud computer (RIG_CLOUD=1, inside a GitHub Codespace). It:
 *
 * - takes in the computer's newest snapshot: checks out its branch and commit, applies the
 *   uncommitted changes and untracked files, imports the project's threads and agent sessions,
 *   and writes the agents' notes (where they are, the computer's description, the user's own
 *   CLAUDE.md / AGENTS.md / GEMINI.md and Claude's memory);
 * - after each finished turn, sends its work back: changed files as a commit on rig-away/<branch>
 *   of the project's repo, and the threads to the cloud/<key> branch of the snapshot repo;
 * - stops its own codespace when no agent has worked and no phone has been connected for a
 *   while (GitHub's idle timer doesn't see background work, so Rig decides).
 *
 * A newer snapshot is only taken in once the computer has taken in the cloud's last export, so the
 * cloud never throws away work the computer hasn't seen.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { CloudStatus, ServerMessage, Thread, ThreadEvent } from "@rigcode/contracts";
import { VERSION } from "../config.js";
import type { RelayConfig } from "../pairing.js";
import type { Store } from "../store.js";
import { ghApi, git, gitOk, run } from "./gh.js";
import { type CloudExportMeta, exportBranch, snapshotBranch } from "./manager.js";
import { pullFolder, pushFolder } from "./repo-folder.js";
import { importSessionFiles } from "./sessions.js";
import {
  claudeProjectDir,
  redactSecrets,
  type SnapshotMeta,
  type ThreadsFile,
} from "./snapshot.js";
import { agentNote, CLOUD_HOME } from "./templates.js";

export type CloudConfig = {
  account: string;
  token: string;
  owner: string;
  repo: string;
  projectName: string;
  key: string;
  snapshotRepo: string;
  computerName: string;
  rigVersion: string;
  relay: RelayConfig;
};

type CloudState = {
  appliedGeneration: number;
  /** Commit with the snapshot's files: what the cloud's work is compared against. */
  base: string | null;
  branch: string | null;
  /** Per thread: the last seq it came with. */
  fromSeq: Record<string, number>;
  exportedId: string | null;
  /** What the last export had: its files (git tree) and each thread's last seq. */
  sentTree?: string | null;
  sentSeq?: Record<string, number>;
  /** Threads whose agent can't resume here (no session file): they get the conversation so far. */
  carry: string[];
  idleMinutes: number;
};

const log = (m: string) => console.log(`[rig:cloud] ${m}`);
const EXCLUDE = ".devcontainer/rig-cloud/";

export const isCloud = () => process.env.RIG_CLOUD === "1";

export function loadCloudConfig(): CloudConfig | null {
  const file = process.env.RIG_CLOUD_CONFIG ?? join(CLOUD_HOME, "config.json");
  try {
    return JSON.parse(readFileSync(file, "utf8")) as CloudConfig;
  } catch {
    return null;
  }
}

/** Before the server starts: the relay keys the computer made for this cloud computer. */
export function writeCloudPairing(cfg: CloudConfig, dataDir: string) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "pairing.json");
  let token = randomBytes(18).toString("base64url");
  try {
    token = (JSON.parse(readFileSync(file, "utf8")) as { token?: string }).token ?? token;
  } catch {}
  writeFileSync(
    file,
    `${JSON.stringify({ enabled: true, token, relay: { ...cfg.relay, enabled: true, keepAwake: false } }, null, 2)}\n`,
    { mode: 0o600 },
  );
}

export class CloudRuntime {
  private state: CloudState;
  private turns = 0;
  private clients = 0;
  private idleSince = Date.now();
  private busy: Promise<unknown> = Promise.resolve();
  private exportTimer: NodeJS.Timeout | undefined;
  private stopping = false;
  readonly repoDir: string;
  projectId = "";

  constructor(
    private cfg: CloudConfig,
    private store: Store,
    private broadcast: (msg: ServerMessage) => void,
    private home = homedir(),
  ) {
    this.repoDir = join("/workspaces", cfg.repo);
    this.state = this.readState();
  }

  private statePath = () => join(CLOUD_HOME, "state.json");

  private readState(): CloudState {
    try {
      return {
        appliedGeneration: 0,
        base: null,
        branch: null,
        fromSeq: {},
        exportedId: null,
        carry: [],
        idleMinutes: 15,
        ...JSON.parse(readFileSync(this.statePath(), "utf8")),
      };
    } catch {
      return {
        appliedGeneration: 0,
        base: null,
        branch: null,
        fromSeq: {},
        exportedId: null,
        carry: [],
        idleMinutes: 15,
      };
    }
  }

  private saveState() {
    writeFileSync(this.statePath(), `${JSON.stringify(this.state, null, 2)}\n`);
  }

  /** One thing at a time: snapshot, export and stop never overlap. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.busy.then(fn, fn);
    this.busy = next.catch(() => {});
    return next;
  }

  /** The project (the codespace's checkout) in Rig's list. */
  ensureProject() {
    const have = this.store.findProjectByPath(this.repoDir);
    this.projectId = (have ?? this.store.addProject(this.cfg.projectName, this.repoDir)).id;
  }

  start() {
    this.ensureProject();
    const tick = setInterval(() => void this.tick(), 30_000);
    tick.unref?.();
    const pull = setInterval(
      () => void this.takeSnapshot().catch((e) => log(`snapshot: ${(e as Error).message}`)),
      2 * 60_000,
    );
    pull.unref?.();
  }

  status(): CloudStatus {
    return {
      ghInstalled: true,
      accounts: [],
      settings: { idleMinutes: this.state.idleMinutes, autoSwitch: false },
      projects: [],
      isCloud: true,
      progress: {},
      errors: {},
    };
  }

  // ---------- Activity ----------

  noteTurns(n: number) {
    const was = this.turns;
    this.turns = n;
    if (n === 0) this.idleSince = Date.now();
    // A turn just finished: send the work back soon (a follow-up message may come first).
    if (was > 0 && n === 0) {
      clearTimeout(this.exportTimer);
      this.exportTimer = setTimeout(
        () => void this.exportWork().catch((e) => log(`export: ${(e as Error).message}`)),
        20_000,
      );
    }
  }

  noteClients(n: number) {
    this.clients = n;
    if (n === 0) this.idleSince = Date.now();
  }

  private async tick() {
    if (this.stopping || this.turns > 0 || this.clients > 0) return;
    if (Date.now() - this.idleSince < this.state.idleMinutes * 60_000) return;
    this.stopping = true;
    try {
      await this.exportWork();
    } catch (e) {
      log(`export before stop: ${(e as Error).message}`);
    }
    log(`idle for ${this.state.idleMinutes} min: stopping the codespace`);
    const name = codespaceName();
    if (!name) return log("no CODESPACE_NAME: can't stop myself");
    try {
      await ghApi({ token: this.cfg.token }, "POST", `/user/codespaces/${name}/stop`);
    } catch (e) {
      this.stopping = false;
      log(`stop failed: ${(e as Error).message}`);
    }
  }

  // ---------- Snapshot in ----------

  /** Downloads the computer's snapshot and takes it in when it's newer and safe to. */
  takeSnapshot(): Promise<boolean> {
    return this.serial(async () => {
      if (this.turns > 0) return false;
      const dir = join(CLOUD_HOME, "snapshot");
      const commit = await pullFolder(
        this.cfg.token,
        this.cfg.snapshotRepo,
        snapshotBranch(this.cfg.key),
        dir,
      );
      if (!commit) return false;
      const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as SnapshotMeta;
      this.state.idleMinutes = meta.settings?.idleMinutes ?? this.state.idleMinutes;
      if (meta.generation <= this.state.appliedGeneration) {
        this.saveState();
        return false;
      }
      if (this.state.exportedId && meta.ackCloudExport !== this.state.exportedId) {
        log("newer snapshot waits until the computer has taken in the cloud's work");
        return false;
      }
      // Work here the computer hasn't seen: send it first, take the snapshot after its ack.
      if (await this.hasUnsentWork()) {
        log("sending the cloud's work back before taking in a newer snapshot");
        await this.doExport();
        return false;
      }
      await this.applyFiles(dir, meta);
      this.applyThreads(dir);
      importSessionFiles(join(dir, "sessions"), this.repoDir, this.home);
      this.writeNotes(dir);
      this.state.appliedGeneration = meta.generation;
      this.state.exportedId = null;
      this.state.sentTree = null;
      this.state.sentSeq = {};
      this.saveState();
      log(`took in the snapshot from ${meta.computer} (${new Date(meta.takenAt).toISOString()})`);
      if (meta.rigVersion && meta.rigVersion !== VERSION && newer(meta.rigVersion, VERSION))
        this.upgrade(meta.rigVersion);
      return true;
    });
  }

  private async applyFiles(dir: string, meta: SnapshotMeta) {
    const cwd = this.repoDir;
    await git(
      this.cfg.token,
      ["fetch", "--quiet", "--prune", this.repoUrl(), "+refs/heads/*:refs/remotes/origin/*"],
      cwd,
      300_000,
    );
    let head = meta.git.head;
    const bundle = join(dir, "git", "unpushed.bundle");
    if (existsSync(bundle))
      await git(null, ["fetch", "--quiet", bundle, "HEAD:refs/rig/unpushed"], cwd, 120_000);
    if (!head || (await git(null, ["cat-file", "-e", `${head}^{commit}`], cwd)).code !== 0) {
      log(`commit ${head} isn't here; starting from origin's default branch`);
      head =
        (
          await gitOk(null, ["rev-parse", "refs/remotes/origin/HEAD"], cwd).catch(() => "")
        ).trim() || null;
    }
    if (!head) throw new Error("No commit to start from");
    const branch = meta.git.branch ?? "rig-cloud-work";
    await gitOk(null, ["checkout", "-q", "-f", "-B", branch, head], cwd);
    await gitOk(null, ["clean", "-fdq", "-e", EXCLUDE], cwd);
    // The cloud's startup files stay, whatever branch is checked out (a rebuild reads them),
    // untracked and ignored so they never end up in the work sent back.
    const exclude = join(cwd, ".git", "info", "exclude");
    mkdirSync(dirname(exclude), { recursive: true });
    const ex = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
    if (!ex.includes(EXCLUDE)) writeFileSync(exclude, `${ex.trimEnd()}\n${EXCLUDE}\n`);
    if (
      (await git(null, ["checkout", "refs/remotes/origin/rig-cloud", "--", EXCLUDE], cwd)).code ===
      0
    )
      await git(null, ["reset", "-q", "--", EXCLUDE], cwd);
    const patch = join(dir, "git", "wip.patch");
    if (existsSync(patch)) {
      const r = await run("git", ["apply", "--binary", "--whitespace=nowarn", patch], { cwd });
      if (r.code !== 0) {
        const r3 = await run("git", ["apply", "--binary", "--3way", "--whitespace=nowarn", patch], {
          cwd,
        });
        if (r3.code !== 0) log(`some uncommitted changes didn't apply: ${r3.stderr.trim()}`);
      }
      // --3way may stage; the computer had them as plain working-tree changes.
      await git(null, ["reset", "-q"], cwd);
    }
    const untracked = join(dir, "git", "untracked");
    if (existsSync(untracked)) copyTree(untracked, cwd);
    this.state.base = await this.commitTree(
      cwd,
      head,
      "Snapshot of the computer's work in progress",
    );
    this.state.branch = branch;
    await gitOk(null, ["update-ref", "refs/rig/base", this.state.base], cwd);
  }

  private async treeOf(commit: string): Promise<string> {
    return (
      await run("git", ["rev-parse", `${commit}^{tree}`], { cwd: this.repoDir })
    ).stdout.trim();
  }

  /** The working tree's files as a git tree (ignored files left out), via a scratch index. */
  private async workTree(cwd: string, parent: string): Promise<string> {
    const env = { GIT_INDEX_FILE: join(CLOUD_HOME, "rig.index") };
    await run("git", ["read-tree", parent], { cwd, env });
    const add = await run("git", ["add", "-A", "."], { cwd, env });
    if (add.code !== 0) throw new Error(`git add: ${add.stderr.trim()}`);
    return (await run("git", ["write-tree"], { cwd, env })).stdout.trim();
  }

  /** A commit of the working tree on top of `parent`, without touching HEAD or the index. */
  private async commitTree(cwd: string, parent: string, message: string): Promise<string> {
    const index = join(CLOUD_HOME, "rig.index");
    const env = {
      GIT_INDEX_FILE: index,
      GIT_AUTHOR_NAME: "Rig cloud computer",
      GIT_AUTHOR_EMAIL: "rig@users.noreply.github.com",
      GIT_COMMITTER_NAME: "Rig cloud computer",
      GIT_COMMITTER_EMAIL: "rig@users.noreply.github.com",
    };
    await run("git", ["read-tree", parent], { cwd, env });
    const add = await run("git", ["add", "-A", "."], { cwd, env });
    if (add.code !== 0) throw new Error(`git add: ${add.stderr.trim()}`);
    const tree = (await run("git", ["write-tree"], { cwd, env })).stdout.trim();
    const parentTree = (await run("git", ["rev-parse", `${parent}^{tree}`], { cwd })).stdout.trim();
    if (tree === parentTree) return parent;
    const c = await run("git", ["commit-tree", tree, "-p", parent, "-m", message], { cwd, env });
    if (c.code !== 0) throw new Error(`git commit-tree: ${c.stderr.trim()}`);
    return c.stdout.trim();
  }

  private applyThreads(dir: string) {
    const file = JSON.parse(readFileSync(join(dir, "threads.json"), "utf8")) as ThreadsFile;
    const sessions = new Set(
      ["claude", "codex"].flatMap((p) => {
        const d = join(dir, "sessions", p);
        return existsSync(d) ? readdirSync(d) : [];
      }),
    );
    const carry = new Set(this.state.carry);
    for (const { thread, events } of file.threads) {
      const resumable =
        thread.sessionId !== null &&
        [...sessions].some((n) => n.includes(thread.sessionId as string)) &&
        (thread.provider === "claude" || thread.provider === "codex");
      if (!resumable && events.some((e) => e.type === "assistant.text")) carry.add(thread.id);
      this.store.importThread(
        { ...thread, worktree: null, sessionId: resumable ? thread.sessionId : null },
        this.projectId,
        events,
      );
      this.state.fromSeq[thread.id] = Math.max(thread.lastSeq, ...events.map((e) => e.seq));
      const t = this.store.getThread(thread.id);
      if (t) this.broadcast({ type: "thread.upserted", thread: t });
    }
    this.state.carry = [...carry];
  }

  /** Where the agents look first: what this place is, and the user's own instructions. */
  private writeNotes(dir: string) {
    const note = agentNote(this.cfg.computerName);
    const mine = (rel: string) => {
      try {
        return readFileSync(join(dir, "context", rel), "utf8");
      } catch {
        return "";
      }
    };
    const write = (dest: string, own: string) => {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(
        dest,
        own ? `${note}\n---\n\n# The user's own instructions from their computer\n\n${own}` : note,
      );
    };
    write(join(this.home, ".claude", "CLAUDE.md"), mine("claude/CLAUDE.md"));
    write(join(this.home, ".codex", "AGENTS.md"), mine("codex/AGENTS.md"));
    write(join(this.home, ".gemini", "GEMINI.md"), mine("gemini/GEMINI.md"));
    const memory = join(dir, "context", "claude", "memory");
    if (existsSync(memory))
      copyTree(
        memory,
        join(this.home, ".claude", "projects", claudeProjectDir(this.repoDir), "memory"),
      );
  }

  /** For agents that can't resume: the conversation so far, once, ahead of the next message. */
  promptPrefix(thread: Thread): string | null {
    if (!this.state.carry.includes(thread.id)) return null;
    this.state.carry = this.state.carry.filter((id) => id !== thread.id);
    this.saveState();
    const events = this.store.eventsAfter(thread.id, 0);
    const lines: string[] = [];
    for (const e of events) {
      if (e.type === "user.message") lines.push(`User: ${e.text}`);
      else if (e.type === "assistant.text") lines.push(`You: ${e.text}`);
    }
    let text = lines.join("\n\n");
    if (text.length > 12_000) text = `…${text.slice(-12_000)}`;
    if (!text) return null;
    return `(This conversation started on the user's computer. What was said so far:)\n\n${text}\n\n(Now the user's new message:)\n\n`;
  }

  // ---------- Work out ----------

  /** Changed files or thread messages since the last snapshot or export. */
  private async hasUnsentWork(): Promise<boolean> {
    if (!this.state.base) return false;
    const tree = await this.workTree(this.repoDir, this.state.base);
    const was = this.state.sentTree ?? (await this.treeOf(this.state.base));
    if (tree !== was) return true;
    const sent = this.state.sentSeq ?? {};
    return this.store
      .listThreads()
      .some(
        (t) =>
          t.projectId === this.projectId &&
          t.lastSeq > (sent[t.id] ?? this.state.fromSeq[t.id] ?? 0),
      );
  }

  exportWork(): Promise<boolean> {
    return this.serial(() => this.doExport());
  }

  private async doExport(): Promise<boolean> {
    {
      if (!this.state.base || !this.state.branch) return false;
      const cwd = this.repoDir;
      if (!(await this.hasUnsentWork())) return false;
      const head = await this.commitTree(cwd, this.state.base, "Work done in Rig's cloud computer");
      const threads = this.store.listThreads().filter((t) => t.projectId === this.projectId);
      const changed = threads.filter((t) => t.lastSeq > (this.state.fromSeq[t.id] ?? 0));
      const awayBranch = `rig-away/${this.state.branch}`;
      if (head !== this.state.base)
        await gitOk(
          this.cfg.token,
          ["push", "--quiet", "--force", this.repoUrl(), `${head}:refs/heads/${awayBranch}`],
          cwd,
          300_000,
        );
      const files =
        head === this.state.base
          ? []
          : (await gitOk(null, ["diff", "--name-only", this.state.base, head], cwd))
              .split("\n")
              .filter(Boolean);
      const out = join(CLOUD_HOME, "export");
      for (const n of existsSync(out) ? readdirSync(out) : [])
        if (n !== ".git") await run("rm", ["-rf", join(out, n)]);
      mkdirSync(out, { recursive: true });
      const file: ThreadsFile = { threads: [] };
      for (const t of changed) {
        const from = this.state.fromSeq[t.id] ?? 0;
        file.threads.push({
          thread: t,
          events: this.store.eventsAfter(t.id, from) as ThreadEvent[],
        });
        if (!t.sessionId) continue;
        if (t.provider === "claude") {
          const src = join(
            this.home,
            ".claude",
            "projects",
            claudeProjectDir(cwd),
            `${t.sessionId}.jsonl`,
          );
          copyRedacted(src, join(out, "sessions", "claude", basename(src)));
        } else if (t.provider === "codex") {
          const src = findFile(join(this.home, ".codex", "sessions"), t.sessionId);
          if (src) copyRedacted(src, join(out, "sessions", "codex", basename(src)));
        }
      }
      writeFileSync(join(out, "threads.json"), redactSecrets(JSON.stringify(file)));
      const meta: CloudExportMeta = {
        exportId: `${Date.now()}`,
        at: Date.now(),
        branch: awayBranch,
        base: this.state.base,
        head,
        files,
        fromSeq: this.state.fromSeq,
        threadsChanged: changed.map((t) => t.id),
        snapshotGeneration: this.state.appliedGeneration,
      };
      writeFileSync(join(out, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
      await pushFolder(
        this.cfg.token,
        this.cfg.snapshotRepo,
        out,
        exportBranch(this.cfg.key),
        "Work from Rig's cloud computer",
        meta.exportId,
      );
      this.state.exportedId = meta.exportId;
      this.state.sentTree = await this.treeOf(head);
      this.state.sentSeq = Object.fromEntries(threads.map((t) => [t.id, t.lastSeq]));
      this.saveState();
      log(`sent back ${files.length} changed files and ${changed.length} threads`);
      return true;
    }
  }

  private repoUrl() {
    return `https://github.com/${this.cfg.owner}/${this.cfg.repo}.git`;
  }

  /** The computer runs a newer Rig: restart into it once nothing is running. */
  private upgrade(version: string) {
    const file = process.env.RIG_CLOUD_CONFIG ?? join(CLOUD_HOME, "config.json");
    try {
      const cfg = JSON.parse(readFileSync(file, "utf8")) as CloudConfig;
      cfg.rigVersion = version;
      writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });
    } catch {
      return;
    }
    const wait = setInterval(() => {
      if (this.turns > 0 || this.clients > 0) return;
      clearInterval(wait);
      log(`restarting into Rig ${version}`);
      process.exit(75);
    }, 30_000);
    wait.unref?.();
  }
}

function codespaceName(): string | null {
  if (process.env.CODESPACE_NAME) return process.env.CODESPACE_NAME;
  try {
    const env = readFileSync("/workspaces/.codespaces/shared/.env", "utf8");
    return /^CODESPACE_NAME=(.+)$/m.exec(env)?.[1]?.trim() ?? null;
  } catch {
    return null;
  }
}

function newer(a: string, b: string) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

function copyTree(src: string, dest: string) {
  for (const n of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, n.name);
    const d = join(dest, n.name);
    if (n.isDirectory()) {
      mkdirSync(d, { recursive: true });
      copyTree(s, d);
    } else {
      mkdirSync(dirname(d), { recursive: true });
      writeFileSync(d, readFileSync(s));
    }
  }
}

function copyRedacted(src: string, dest: string) {
  try {
    const text = readFileSync(src, "utf8");
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, redactSecrets(text));
  } catch {}
}

function findFile(root: string, part: string): string | null {
  if (!existsSync(root)) return null;
  for (const n of readdirSync(root, { withFileTypes: true })) {
    const p = join(root, n.name);
    if (n.isDirectory()) {
      const hit = findFile(p, part);
      if (hit) return hit;
    } else if (n.name.includes(part) && n.name.endsWith(".jsonl")) return p;
  }
  return null;
}
