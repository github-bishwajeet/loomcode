import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { access, constants } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { app } from "electron";

const run = promisify(execFile);

/**
 * Self-updater for builds that aren't signed with an Apple Developer ID (Squirrel.Mac, and so
 * electron-updater, refuse those). It reads latest.json from the newest GitHub release, downloads
 * the disk image with Node (so macOS doesn't quarantine it), checks its SHA-256, and stages the new
 * Rig.app. The swap happens after Rig quits: right away when the user clicks Restart, or on the next
 * normal quit.
 */

/** Published next to the DMG on every release by scripts/package.mjs. */
export type Manifest = {
  version: string;
  url: string;
  sha256: string;
  size: number;
  notes?: string;
};

export type UpdateState =
  | { status: "idle" | "checking" | "current" }
  | { status: "downloading"; version: string; received: number; total: number }
  | { status: "ready"; version: string; notes?: string }
  | { status: "unsupported"; version: string; reason: string; url: string }
  | { status: "error"; message: string };

const FEED =
  process.env.RIG_UPDATE_FEED ??
  "https://github.com/github-bishwajeet/rigcode/releases/latest/download/latest.json";
const RELEASES = "https://github.com/github-bishwajeet/rigcode/releases/latest";
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/** -1, 0 or 1 for x.y.z versions. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** The running Rig.app bundle, or null in dev and on other platforms. */
function currentBundle(): string | null {
  if (!app.isPackaged || process.platform !== "darwin") return null;
  const m = app.getAppPath().match(/^(.*?\.app)\//);
  return m?.[1] ?? null;
}

export class Updater {
  state: UpdateState = { status: "idle" };
  private staged: { app: string; version: string } | null = null;
  private busy = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private dir: string,
    private emit: (state: UpdateState) => void,
    private log: (line: string) => void,
  ) {}

  get enabled() {
    return currentBundle() !== null || !!process.env.RIG_UPDATE_FEED;
  }

  start() {
    if (!this.enabled) return;
    setTimeout(() => void this.check(), 15_000);
    this.timer = setInterval(() => void this.check(), CHECK_EVERY_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  private set(state: UpdateState) {
    this.state = state;
    this.emit(state);
  }

  /** Looks for a newer release and, if there is one, downloads and stages it. */
  async check(): Promise<UpdateState> {
    if (!this.enabled || this.busy || this.staged) return this.state;
    this.busy = true;
    const quiet = this.state.status === "idle" || this.state.status === "current";
    if (!quiet) this.set({ status: "checking" });
    try {
      const res = await fetch(FEED, { headers: { "cache-control": "no-cache" } });
      if (!res.ok) throw new Error(`Update check failed (${res.status})`);
      const m = (await res.json()) as Manifest;
      if (!m.version || !m.url || !/^[0-9a-f]{64}$/.test(m.sha256))
        throw new Error("The update information is incomplete");
      if (compareVersions(m.version, app.getVersion()) <= 0) {
        this.set({ status: "current" });
        return this.state;
      }
      this.log(`Update ${m.version} available`);
      const why = await this.cannotInstall();
      if (why) {
        this.set({ status: "unsupported", version: m.version, reason: why, url: RELEASES });
        return this.state;
      }
      await this.download(m);
    } catch (err) {
      this.log(`Update failed: ${(err as Error).message}`);
      this.set({ status: "error", message: (err as Error).message });
    } finally {
      this.busy = false;
    }
    return this.state;
  }

  /** Reasons Rig can't replace itself, so the UI can offer the download page instead. */
  private async cannotInstall(): Promise<string | null> {
    const bundle = currentBundle();
    if (!bundle)
      return process.env.RIG_UPDATE_FEED ? null : "Updates work in the packaged app only";
    if (bundle.includes("/AppTranslocation/"))
      return "Move Rig to your Applications folder to get updates automatically";
    if (bundle.startsWith("/Volumes/"))
      return "Rig is running from the disk image. Move it to Applications to get updates";
    try {
      await access(dirname(bundle), constants.W_OK);
    } catch {
      return `Rig can't write to ${dirname(bundle)}`;
    }
    return null;
  }

  private async download(m: Manifest) {
    const work = join(this.dir, m.version);
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    const dmg = join(work, "Rig.dmg");

    const res = await fetch(m.url);
    if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
    const total = Number(res.headers.get("content-length")) || m.size || 0;
    let received = 0;
    let lastEmit = 0;
    const hash = createHash("sha256");
    const body = Readable.fromWeb(res.body as never);
    body.on("data", (chunk: Buffer) => {
      received += chunk.length;
      hash.update(chunk);
      if (Date.now() - lastEmit > 250) {
        lastEmit = Date.now();
        this.set({ status: "downloading", version: m.version, received, total });
      }
    });
    await pipeline(body, createWriteStream(dmg));
    if (hash.digest("hex") !== m.sha256)
      throw new Error("The download was damaged. Try again later.");

    // Unpack the app next to the download; the swap happens after Rig quits.
    const mount = join(work, "mnt");
    mkdirSync(mount);
    await run("hdiutil", ["attach", "-quiet", "-nobrowse", "-readonly", "-mountpoint", mount, dmg]);
    const staged = join(work, "Rig.app");
    try {
      await run("ditto", [join(mount, "Rig.app"), staged]);
    } finally {
      await run("hdiutil", ["detach", "-quiet", mount]).catch(() => {});
    }
    rmSync(dmg, { force: true });

    const plist = readFileSync(join(staged, "Contents", "Info.plist"), "utf8");
    const version = plist.match(/CFBundleShortVersionString<\/key>\s*<string>([^<]+)/)?.[1];
    if (version !== m.version) throw new Error(`Expected Rig ${m.version}, got ${version}`);
    await run("codesign", ["--verify", "--deep", staged]);

    this.staged = { app: staged, version: m.version };
    this.log(`Update ${m.version} ready`);
    this.set({ status: "ready", version: m.version, notes: m.notes });
  }

  /**
   * Swaps in the staged app once this process has exited, then (optionally) opens it.
   * Returns false when nothing is staged.
   */
  installOnExit(relaunch: boolean): boolean {
    // (Test feeds set with RIG_UPDATE_FEED never relaunch, so a test copy can't open the real Rig.)
    const bundle = currentBundle();
    if (!this.staged || !bundle) return false;
    const script = join(this.dir, "install.sh");
    writeFileSync(
      script,
      `#!/bin/sh
# Written by Rig's updater. Waits for Rig to quit, then replaces the app.
while kill -0 ${process.pid} 2>/dev/null; do sleep 0.2; done
NEW=${q(this.staged.app)}
APP=${q(bundle)}
OLD="$APP.old"
rm -rf "$OLD"
if mv "$APP" "$OLD" && mv "$NEW" "$APP"; then
  rm -rf "$OLD"
  xattr -dr com.apple.quarantine "$APP" 2>/dev/null
else
  [ -d "$APP" ] || mv "$OLD" "$APP"
fi
${relaunch && !process.env.RIG_UPDATE_FEED ? 'open "$APP"' : ""}
rm -rf ${q(dirname(this.staged.app))}
`,
      { mode: 0o755 },
    );
    spawn("/bin/sh", [script], { detached: true, stdio: "ignore" }).unref();
    this.log(
      `Installing update ${this.staged.version}${relaunch ? " and relaunching" : " on quit"}`,
    );
    this.staged = null;
    return true;
  }

  /** Leftovers from an update that was staged but never installed. */
  cleanup() {
    if (existsSync(this.dir) && !this.staged) rmSync(this.dir, { recursive: true, force: true });
  }
}

/** Single-quotes a path for /bin/sh. */
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
