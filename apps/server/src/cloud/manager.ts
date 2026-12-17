/**
 * This computer's side of the cloud computer: sets a project's codespace up, keeps its snapshot
 * current (every 15 minutes, a few minutes after changes, and before sleep), takes in the work the
 * cloud did while this computer was away, and removes it all again.
 *
 * Records live in <data>/cloud.json; snapshots are staged in <data>/cloud/<key>/ before upload.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type {
  CloudPhoneComputer,
  CloudProject,
  CloudSettings,
  CloudStatus,
  CloudWork,
  Project,
  ServerMessage,
  Thread,
} from "@rigcode/contracts";
import { findBinary } from "../agents/detect.js";
import { dataDir, VERSION } from "../config.js";
import { GitError } from "../git.js";
import { githubRemote } from "../github.js";
import { accountFor, listGitHubAccounts, tokenFor } from "../github-accounts.js";
import { newRelayConfig, type RelayConfig } from "../pairing.js";
import type { Store } from "../store.js";
import {
  CLOUD_BRANCH,
  createCodespace,
  DEVCONTAINER,
  deleteBranch,
  deleteCodespace,
  ensureCloudBranch,
  ensureSnapshotRepo,
  type Gh,
  getCodespace,
  getRepo,
  ghCodespace,
  git,
  gitOk,
  run,
  SNAPSHOT_REPO,
  startCodespace,
  stopCodespace,
  waitAvailable,
} from "./gh.js";
import { deleteRemoteBranch, pullFolder, pushFolder } from "./repo-folder.js";
import { importSessionFiles } from "./sessions.js";
import { buildSnapshot, type ThreadsFile } from "./snapshot.js";
import {
  CLOUD_HOME,
  CLOUD_README,
  devcontainerJson,
  featureInstall,
  featureJson,
  startSh,
} from "./templates.js";

const SYNC_EVERY_MS = 15 * 60_000;
const SYNC_AFTER_CHANGE_MS = 3 * 60_000;
const CHECK_CLOUD_EVERY_MS = 10 * 60_000;
/** GitHub's own idle stop, a safety net: Rig stops the codespace itself well before. */
const GITHUB_IDLE_MINUTES = 240;

export type CloudRecord = {
  projectId: string;
  owner: string;
  repo: string;
  account: string;
  codespace: string;
  relay: RelayConfig;
  setupAt: number;
  lastSyncAt: number | null;
  lastSyncError: string | null;
  /** Cloud export this computer has taken in. */
  importedExport: string | null;
  pendingWork: CloudWork | null;
};

type CloudFile = { settings: CloudSettings; projects: Record<string, CloudRecord> };

/** What the cloud leaves for this computer (cloud/<key> branch, meta.json). */
export type CloudExportMeta = {
  exportId: string;
  at: number;
  branch: string;
  base: string;
  head: string;
  files: string[];
  /** Per thread: the last seq it had from this computer's snapshot. */
  fromSeq: Record<string, number>;
  threadsChanged: string[];
  snapshotGeneration: number;
};

export const keyOf = (owner: string, repo: string) => `${owner}__${repo}`.toLowerCase();
export const snapshotBranch = (key: string) => `snapshot/${key}`;
export const exportBranch = (key: string) => `cloud/${key}`;

const DEFAULT_SETTINGS: CloudSettings = { idleMinutes: 15, autoSwitch: true };

export class CloudManager {
  private file: CloudFile;
  private progress: Record<string, string> = {};
  private errors: Record<string, string> = {};
  private states = new Map<string, { at: number; state: string | null; webUrl: string | null }>();
  private syncing = new Map<string, Promise<void>>();
  private changeTimers = new Map<string, NodeJS.Timeout>();
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private store: Store,
    private broadcast: (msg: ServerMessage) => void,
    private computerName = hostname().replace(/\.local$/, ""),
  ) {
    this.file = this.read();
  }

  private path = () => join(dataDir(), "cloud.json");

  private read(): CloudFile {
    try {
      const raw = JSON.parse(readFileSync(this.path(), "utf8")) as Partial<CloudFile>;
      return {
        settings: { ...DEFAULT_SETTINGS, ...raw.settings },
        projects: raw.projects ?? {},
      };
    } catch {
      return { settings: { ...DEFAULT_SETTINGS }, projects: {} };
    }
  }

  private save() {
    writeFileSync(this.path(), `${JSON.stringify(this.file, null, 2)}\n`, { mode: 0o600 });
  }

  /** Timers for syncing and checking on the cloud's work. */
  start() {
    const every = setInterval(() => void this.syncAll("timer").catch(() => {}), SYNC_EVERY_MS);
    const check = setInterval(() => void this.checkAll().catch(() => {}), CHECK_CLOUD_EVERY_MS);
    every.unref?.();
    check.unref?.();
    this.timers.push(every, check);
    // Soon after start: take in work the cloud did while this computer was off.
    const first = setTimeout(() => void this.checkAll().catch(() => {}), 20_000);
    first.unref?.();
    this.timers.push(first);
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    for (const t of this.changeTimers.values()) clearTimeout(t);
  }

  /** A thread of the project changed: upload a fresh snapshot a few minutes later. */
  noteChange(projectId: string) {
    if (!this.file.projects[projectId] || this.changeTimers.has(projectId)) return;
    const t = setTimeout(() => {
      this.changeTimers.delete(projectId);
      void this.sync(projectId).catch(() => {});
    }, SYNC_AFTER_CHANGE_MS);
    t.unref?.();
    this.changeTimers.set(projectId, t);
  }

  private async gh(account: string): Promise<Gh> {
    const token = await tokenFor(account);
    if (!token) throw new GitError(`${account} isn't signed in to gh on this computer anymore.`);
    return { token };
  }

  private project(projectId: string): Project {
    const p = this.store.getProject(projectId);
    if (!p) throw new GitError("Project not found");
    return p;
  }

  private emit() {
    void this.status().then((status) => this.broadcast({ type: "cloud", status }));
  }

  private setProgress(projectId: string, text: string | null) {
    if (text) this.progress[projectId] = text;
    else delete this.progress[projectId];
    this.emit();
  }

  // ---------- Status ----------

  async status(refresh = false): Promise<CloudStatus> {
    const accounts = await listGitHubAccounts(refresh);
    const projects: CloudProject[] = [];
    for (const r of Object.values(this.file.projects)) {
      if (!this.store.getProject(r.projectId)) continue;
      let s = this.states.get(r.projectId);
      if (!r.codespace) s = { at: Date.now(), state: "Creating", webUrl: null };
      else if (refresh || !s || Date.now() - s.at > 20_000) {
        try {
          const c = await getCodespace(await this.gh(r.account), r.codespace);
          s = { at: Date.now(), state: c?.state ?? "Deleted", webUrl: c?.web_url ?? null };
        } catch {
          s = { at: Date.now(), state: null, webUrl: s?.webUrl ?? null };
        }
        this.states.set(r.projectId, s);
      }
      projects.push({
        projectId: r.projectId,
        repo: { owner: r.owner, repo: r.repo, url: `https://github.com/${r.owner}/${r.repo}` },
        account: r.account,
        codespace: r.codespace,
        state: s.state,
        webUrl: s.webUrl,
        lastSyncAt: r.lastSyncAt,
        lastSyncError: r.lastSyncError,
        pendingWork: r.pendingWork,
        setupAt: r.setupAt,
      });
    }
    return {
      ghInstalled: findBinary(["gh"]) !== null,
      accounts: accounts
        .filter((a) => a.ok)
        .map((a) => ({ login: a.login, codespaceScope: (a.scopes ?? []).includes("codespace") })),
      settings: this.file.settings,
      projects,
      isCloud: false,
      progress: { ...this.progress },
      errors: { ...this.errors },
    };
  }

  setSettings(patch: Partial<CloudSettings>): CloudSettings {
    this.file.settings = { ...this.file.settings, ...patch };
    this.save();
    // The cloud reads the idle time from the snapshot.
    for (const id of Object.keys(this.file.projects)) this.noteChange(id);
    this.emit();
    return this.file.settings;
  }

  // ---------- Setup ----------

  /** Starts setting the project's cloud computer up; progress arrives as `cloud` messages. */
  setup(projectId: string): CloudStatus["progress"] {
    if (this.progress[projectId]) return this.progress;
    if (this.file.projects[projectId])
      throw new GitError("This project already has a cloud computer.");
    delete this.errors[projectId];
    this.setProgress(projectId, "Checking the project on GitHub…");
    void this.doSetup(projectId)
      .then(() => this.setProgress(projectId, null))
      .catch((e) => {
        this.errors[projectId] = (e as Error).message;
        this.setProgress(projectId, null);
      });
    return this.progress;
  }

  private async doSetup(projectId: string) {
    const project = this.project(projectId);
    const remote = await githubRemote(project.path);
    if (!remote)
      throw new GitError("Publish this project to GitHub first (the GitHub button in a thread).");
    const { owner, repo } = remote.repo;
    const account = await accountFor(owner, repo);
    if (!account) throw new GitError("Sign in to GitHub once with: gh auth login");
    const scopes = (await listGitHubAccounts(true)).find((a) => a.login === account)?.scopes ?? [];
    if (!scopes.includes("codespace"))
      throw new GitError(
        `gh needs the codespace permission for ${account}. Run: gh auth switch --user ${account} && gh auth refresh -h github.com -s codespace`,
      );
    const gh = await this.gh(account);
    const info = await getRepo(gh, owner, repo);
    if (!info) throw new GitError(`${account} can't see ${owner}/${repo} on GitHub.`);
    if (info.owner.type === "Organization")
      throw new GitError(
        `${owner}/${repo} belongs to an organization, which pays for its codespaces. Rig only sets up cloud computers on your own repos for now.`,
      );

    this.setProgress(projectId, `Creating the private ${SNAPSHOT_REPO} repo for snapshots…`);
    await ensureSnapshotRepo(gh, account);

    this.setProgress(projectId, `Adding the ${CLOUD_BRANCH} startup branch…`);
    await ensureCloudBranch(gh, owner, repo, info.default_branch, {
      [DEVCONTAINER]: devcontainerJson(),
      ".devcontainer/rig-cloud/rig/devcontainer-feature.json": featureJson(),
      ".devcontainer/rig-cloud/rig/install.sh": featureInstall(),
      ".devcontainer/rig-cloud/README.md": CLOUD_README,
    });

    const record: CloudRecord = {
      projectId,
      owner,
      repo,
      account,
      codespace: "",
      relay: newRelayConfig(true),
      setupAt: Date.now(),
      lastSyncAt: null,
      lastSyncError: null,
      importedExport: null,
      pendingWork: null,
    };

    this.setProgress(projectId, "Uploading the first snapshot…");
    this.file.projects[projectId] = record;
    try {
      await this.sync(projectId, true);

      this.setProgress(projectId, "Creating the codespace…");
      const cs = await createCodespace(gh, owner, repo, { idleMinutes: GITHUB_IDLE_MINUTES });
      record.codespace = cs.name;
      this.save();

      this.setProgress(projectId, "Waiting for the codespace to start…");
      await waitAvailable(gh, cs.name, (s) => this.setProgress(projectId, `Codespace: ${s}…`));

      this.setProgress(projectId, "Installing Rig in the codespace…");
      await this.install(record, gh.token);
      this.save();
    } catch (e) {
      // Leave nothing half made behind.
      const gone = this.file.projects[projectId];
      delete this.file.projects[projectId];
      this.save();
      if (gone?.codespace) await deleteCodespace(gh, gone.codespace).catch(() => {});
      throw e;
    }
  }

  /** Copies the config and start script in, and starts Rig there now. */
  private async install(r: CloudRecord, token: string) {
    const project = this.project(r.projectId);
    const config = {
      account: r.account,
      token,
      owner: r.owner,
      repo: r.repo,
      projectName: project.name,
      key: keyOf(r.owner, r.repo),
      snapshotRepo: `${r.account}/${SNAPSHOT_REPO}`,
      computerName: this.computerName,
      rigVersion: VERSION,
      relay: r.relay,
    };
    const script = [
      `set -e`,
      // /workspaces may belong to root in this image: make Rig's folder the user's own.
      `mkdir -p ${CLOUD_HOME} 2>/dev/null || { sudo mkdir -p ${CLOUD_HOME} && sudo chown "$(id -u):$(id -g)" ${CLOUD_HOME}; }`,
      `mkdir -p ${CLOUD_HOME}/server`,
      `umask 077`,
      `cat > ${CLOUD_HOME}/config.json <<'RIGCFG'\n${JSON.stringify(config, null, 2)}\nRIGCFG`,
      `cat > ${CLOUD_HOME}/start.sh <<'RIGSTART'\n${startSh()}RIGSTART`,
      `chmod 700 ${CLOUD_HOME}/start.sh`,
      `chmod 600 ${CLOUD_HOME}/config.json`,
    ].join("\n");
    // Right after it's Available the codespace's ssh can still be coming up: retry a while.
    let put = await ghCodespace(token, ["ssh", "-c", r.codespace, "--", "bash -s"], {
      input: `${script}\n`,
      timeoutMs: 180_000,
    });
    for (
      let i = 0;
      i < 6 && put.code !== 0 && /ssh|rpc|deadline|timed out|connect/i.test(put.stderr);
      i++
    ) {
      await new Promise((res) => setTimeout(res, 15_000));
      put = await ghCodespace(token, ["ssh", "-c", r.codespace, "--", "bash -s"], {
        input: `${script}\n`,
        timeoutMs: 180_000,
      });
    }
    if (put.code !== 0)
      throw new GitError(
        `Couldn't set up the codespace: ${(put.stderr + put.stdout).trim().split("\n").slice(-3).join(" ")}`,
      );
    // GitHub falls back to a bare recovery container when the dev container can't be built.
    const check = await ghCodespace(
      token,
      ["ssh", "-c", r.codespace, "--", "test -x /usr/local/share/rig-init.sh && echo rig-ready"],
      { timeoutMs: 120_000 },
    );
    if (!check.stdout.includes("rig-ready"))
      throw new GitError(
        "GitHub couldn't build the codespace's container (it started a recovery container instead). Open the codespace in the browser to see why, then remove and set up again.",
      );
    // A development build has no published rig-server.mjs for its version: copy this one in.
    const bundle = localServerBundle();
    if (bundle) {
      const cp = await ghCodespace(token, [
        "cp",
        "-c",
        r.codespace,
        "-e",
        bundle,
        `remote:${CLOUD_HOME}/server/rig-server-${VERSION}.mjs`,
      ]);
      if (cp.code !== 0) throw new GitError(`Couldn't copy Rig in: ${cp.stderr.trim()}`);
    }
    const go = await ghCodespace(
      token,
      [
        "ssh",
        "-c",
        r.codespace,
        "--",
        `setsid nohup ${CLOUD_HOME}/start.sh >/dev/null 2>&1 < /dev/null & sleep 1; echo started`,
      ],
      { timeoutMs: 120_000 },
    );
    if (go.code !== 0)
      throw new GitError(`Couldn't start Rig in the codespace: ${go.stderr.trim()}`);
  }

  // ---------- Snapshots ----------

  async syncAll(_why: string) {
    for (const id of Object.keys(this.file.projects)) await this.sync(id).catch(() => {});
  }

  /** Uploads the project's snapshot if anything changed. */
  sync(projectId: string, force = false): Promise<void> {
    const running = this.syncing.get(projectId);
    if (running) return running;
    const p = this.doSync(projectId, force).finally(() => this.syncing.delete(projectId));
    this.syncing.set(projectId, p);
    return p;
  }

  private async doSync(projectId: string, force: boolean) {
    const r = this.file.projects[projectId];
    if (!r) return;
    const project = this.store.getProject(projectId);
    if (!project) return;
    const key = keyOf(r.owner, r.repo);
    const dir = join(dataDir(), "cloud", key, "snapshot");
    try {
      const gh = await this.gh(r.account);
      const meta = await buildSnapshot({
        store: this.store,
        project,
        out: dir,
        owner: r.owner,
        repo: r.repo,
        computer: this.computerName,
        ackCloudExport: r.importedExport,
        idleMinutes: this.file.settings.idleMinutes,
      });
      // meta.json changes every time (its generation); upload only for real changes.
      const stable = JSON.stringify({ ...meta, generation: 0, takenAt: 0 });
      const metaFile = join(dir, "meta.json");
      const full = readFileSync(metaFile, "utf8");
      writeFileSync(metaFile, stable);
      let pushed = false;
      try {
        pushed = await pushFolder(
          gh.token,
          `${r.account}/${SNAPSHOT_REPO}`,
          dir,
          snapshotBranch(key),
          `Snapshot of ${this.computerName}`,
          force ? String(Date.now()) : "",
        );
      } finally {
        writeFileSync(metaFile, full);
      }
      if (pushed || force) {
        // Again with the real meta.json, so the cloud sees the new generation.
        await pushFolder(
          gh.token,
          `${r.account}/${SNAPSHOT_REPO}`,
          dir,
          snapshotBranch(key),
          `Snapshot of ${this.computerName}`,
          String(meta.generation),
        );
      }
      r.lastSyncAt = Date.now();
      r.lastSyncError = null;
    } catch (e) {
      r.lastSyncError = (e as Error).message;
    }
    this.save();
    this.emit();
  }

  // ---------- Work from the cloud ----------

  async checkAll() {
    for (const id of Object.keys(this.file.projects)) await this.check(id).catch(() => {});
  }

  /** Takes in threads the cloud worked on and notes changed files to bring back. */
  async check(projectId: string) {
    const r = this.file.projects[projectId];
    if (!r) return;
    const key = keyOf(r.owner, r.repo);
    const gh = await this.gh(r.account);
    const dir = join(dataDir(), "cloud", key, "from-cloud");
    const commit = await pullFolder(
      gh.token,
      `${r.account}/${SNAPSHOT_REPO}`,
      exportBranch(key),
      dir,
    );
    if (!commit) return;
    const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as CloudExportMeta;
    if (meta.exportId === r.importedExport) return;
    const file = JSON.parse(readFileSync(join(dir, "threads.json"), "utf8")) as ThreadsFile;
    let threads = 0;
    for (const { thread, events } of file.threads) {
      if (!meta.threadsChanged.includes(thread.id)) continue;
      const local = this.store.getThread(thread.id);
      const from = meta.fromSeq[thread.id] ?? 0;
      // Messages here after the snapshot that the cloud doesn't have: both sides went on.
      const cloudSeen = new Set(events.map((e) => `${e.seq}:${e.createdAt}`));
      const divergent =
        local !== undefined &&
        local.lastSeq > from &&
        this.store
          .eventsAfter(thread.id, from)
          .some((e) => !cloudSeen.has(`${e.seq}:${e.createdAt}`));
      if (local && divergent) {
        // Both sides went on: keep this computer's thread and add the cloud's as its own.
        const copy: Thread = {
          ...thread,
          id: crypto.randomUUID(),
          title: `${thread.title} (cloud)`,
          sessionId: null,
        };
        this.store.importThread(
          copy,
          projectId,
          events.map((e) => ({ ...e, threadId: copy.id })),
        );
        this.broadcast({
          type: "thread.upserted",
          thread: this.store.getThread(copy.id) as Thread,
        });
      } else {
        const keep = local?.sessionId ?? null;
        // Claude Code and Codex sessions continue from the cloud's copy.
        this.store.importThread(
          { ...thread, sessionId: thread.sessionId ?? keep },
          projectId,
          events.filter((e) => e.seq > (local?.lastSeq ?? 0)),
        );
        this.broadcast({
          type: "thread.upserted",
          thread: this.store.getThread(thread.id) as Thread,
        });
      }
      threads++;
    }
    await this.importSessions(join(dir, "sessions"), this.project(projectId).path);
    r.importedExport = meta.exportId;
    r.pendingWork =
      meta.files.length > 0
        ? {
            branch: meta.branch,
            base: meta.base,
            files: meta.files,
            threads,
            at: meta.at,
          }
        : r.pendingWork;
    this.save();
    // The ack goes out with the next snapshot: the cloud may now take newer ones.
    await this.sync(projectId, true).catch(() => {});
    this.emit();
  }

  /** Claude Code / Codex session files the cloud wrote, so threads resume here too. */
  private async importSessions(dir: string, projectPath: string) {
    importSessionFiles(dir, projectPath);
  }

  /** Applies the cloud's changes to the files here (3-way), or leaves them on their branch. */
  async bringBack(
    projectId: string,
    apply: boolean,
  ): Promise<{ applied: boolean; conflicts: string[] }> {
    const r = this.file.projects[projectId];
    if (!r?.pendingWork) throw new GitError("There's no cloud work to bring back.");
    const work = r.pendingWork;
    if (!apply) {
      r.pendingWork = null;
      this.save();
      this.emit();
      return { applied: false, conflicts: [] };
    }
    const project = this.project(projectId);
    const gh = await this.gh(r.account);
    const remote = await githubRemote(project.path);
    const url = `https://github.com/${r.owner}/${r.repo}.git`;
    await gitOk(
      gh.token,
      ["fetch", "--quiet", url, `refs/heads/${work.branch}:refs/rig/cloud-work`],
      project.path,
      300_000,
    );
    const diff = await git(
      null,
      ["diff", "--binary", work.base, "refs/rig/cloud-work"],
      project.path,
      60_000,
    );
    if (diff.code !== 0)
      throw new GitError(`Couldn't read the cloud's changes: ${diff.stderr.trim()}`);
    const res = await run("git", ["apply", "--3way", "--whitespace=nowarn", "-"], {
      cwd: project.path,
      input: diff.stdout,
      timeoutMs: 120_000,
    });
    const conflicts = [...(res.stderr + res.stdout).matchAll(/^U\s+(.+)$|conflicts? in (.+)$/gm)]
      .map((m) => (m[1] ?? m[2] ?? "").trim())
      .filter(Boolean);
    if (res.code !== 0 && !conflicts.length)
      throw new GitError(
        `Couldn't apply the cloud's changes: ${res.stderr.trim().split("\n").slice(-2).join(" ")}`,
      );
    // Like an agent's edits: changed files, nothing staged (the user's own staging stays).
    if (!conflicts.length) await git(null, ["reset", "-q", "--", ...work.files], project.path);
    // Keep the commits reachable from the branch until the user is happy; drop the local ref.
    await git(null, ["update-ref", "-d", "refs/rig/cloud-work"], project.path);
    if (remote && !conflicts.length)
      await deleteRemoteBranch(gh.token, `${r.owner}/${r.repo}`, work.branch, project.path).catch(
        () => {},
      );
    r.pendingWork = null;
    this.save();
    void this.sync(projectId, true).catch(() => {});
    this.emit();
    return { applied: true, conflicts };
  }

  // ---------- Waking, stopping, removing ----------

  async wake(projectId: string) {
    const r = this.record(projectId);
    const gh = await this.gh(r.account);
    const c = await getCodespace(gh, r.codespace);
    if (!c)
      throw new GitError("The codespace is gone. Remove the cloud computer and set it up again.");
    if (c.state !== "Available" && c.state !== "Starting") await startCodespace(gh, r.codespace);
    this.states.delete(projectId);
    this.emit();
  }

  async stopCloud(projectId: string) {
    const r = this.record(projectId);
    await stopCodespace(await this.gh(r.account), r.codespace);
    this.states.delete(projectId);
    this.emit();
  }

  async remove(projectId: string) {
    const r = this.record(projectId);
    const gh = await this.gh(r.account);
    const key = keyOf(r.owner, r.repo);
    if (r.codespace) await deleteCodespace(gh, r.codespace);
    await deleteBranch(gh, r.owner, r.repo, CLOUD_BRANCH);
    for (const b of [snapshotBranch(key), exportBranch(key)])
      await deleteBranch(gh, r.account, SNAPSHOT_REPO, b);
    rmSync(join(dataDir(), "cloud", key), { recursive: true, force: true });
    delete this.file.projects[projectId];
    this.save();
    this.emit();
  }

  private record(projectId: string): CloudRecord {
    const r = this.file.projects[projectId];
    if (!r) throw new GitError("This project has no cloud computer.");
    return r;
  }

  /** Relay keys and wake details for a paired phone. */
  async phoneComputers(): Promise<CloudPhoneComputer[]> {
    const out: CloudPhoneComputer[] = [];
    for (const r of Object.values(this.file.projects)) {
      const project = this.store.getProject(r.projectId);
      if (!project || !r.codespace) continue;
      const token = await tokenFor(r.account);
      if (!token) continue;
      out.push({
        projectId: r.projectId,
        name: `${project.name} (cloud)`,
        relay: { room: r.relay.room, secret: r.relay.secret },
        codespace: r.codespace,
        account: r.account,
        githubToken: token,
        autoSwitch: this.file.settings.autoSwitch,
      });
    }
    return out;
  }

  hasProjects() {
    return Object.keys(this.file.projects).length > 0;
  }
}

/** The server bundle this Rig runs from, when it's the packaged one (index.mjs). */
function localServerBundle(): string | null {
  const self = process.argv[1] ?? "";
  if (self.endsWith(".mjs") && existsSync(self)) return self;
  const staged = join(process.cwd(), "..", "desktop", "stage", "server", "index.mjs");
  return process.env.RIG_DEV_SERVER_BUNDLE ?? (existsSync(staged) ? staged : null);
}
