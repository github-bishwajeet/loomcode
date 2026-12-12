import { type ChildProcess, fork } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, renameSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { loadShellEnv } from "./shell-env";

const isDev = !app.isPackaged;
const DEV_URL = process.env.RIG_DEV_URL ?? "http://127.0.0.1:5173";
const dataDir = process.env.RIG_DATA_DIR ?? defaultDataDir();
const logFile = join(dataDir, "logs", "desktop.log");

/** ~/.rigcode, moved over from ~/.loomcode (the app's old name) on first start. Mirrors
 *  migrateLegacyDataDir in apps/server/src/config.ts; must run before anything writes the folder. */
function defaultDataDir(): string {
  const dir = join(homedir(), ".rigcode");
  const legacy = join(homedir(), ".loomcode");
  if (!existsSync(dir) && existsSync(legacy)) {
    try {
      renameSync(legacy, dir);
      for (const suffix of ["", "-wal", "-shm"]) {
        const old = join(dir, `loom.db${suffix}`);
        if (existsSync(old)) renameSync(old, join(dir, `rig.db${suffix}`));
      }
      symlinkSync(dir, legacy);
    } catch {
      // Best effort: start fresh rather than refuse to open.
    }
  }
  return dir;
}

let win: BrowserWindow | null = null;
let server: ChildProcess | null = null;
let quitting = false;
const recentLogs: string[] = [];

function log(line: string) {
  recentLogs.push(line);
  if (recentLogs.length > 200) recentLogs.shift();
  try {
    appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
  } catch {}
}

const LOADING_HTML = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;
background:#0a0a0a;color:#a3a3a3;font:14px -apple-system,system-ui,sans-serif;-webkit-app-region:drag">
<div style="text-align:center"><div style="width:48px;height:48px;border-radius:11px;background:#0d9488;color:#fff;
font:600 24px system-ui;display:flex;align-items:center;justify-content:center;margin:0 auto 16px">L</div>
Starting Rig…</div></body></html>`)}`;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 820,
    minHeight: 520,
    title: "Rig",
    backgroundColor: "#0a0a0a",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: { x: 14, y: 14 },
    show: false,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.once("ready-to-show", () => win?.show());
  win.on("closed", () => {
    win = null;
  });

  // Links open in the real browser; the window only ever shows Rig.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    const current = win?.webContents.getURL() ?? "";
    if (!current.startsWith("data:") && new URL(url).origin !== new URL(current).origin) {
      e.preventDefault();
      if (/^https?:/.test(url)) void shell.openExternal(url);
    }
  });

  void win.loadURL(LOADING_HTML);
}

/** Loads a URL, retrying while the dev server is still starting. */
async function loadWhenReady(url: string, attempts = 60) {
  for (let i = 0; i < attempts; i++) {
    try {
      await win?.loadURL(url);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  dialog.showErrorBox("Rig", `Could not load ${url}. Is \`bun dev\` running?`);
}

/** Starts the bundled Rig server using Electron's own Node runtime. */
function startServer(env: NodeJS.ProcessEnv): Promise<number> {
  const appDir = app.getAppPath();
  return new Promise((resolve, reject) => {
    const child = fork(join(appDir, "server", "index.mjs"), [], {
      cwd: appDir,
      env: {
        ...env,
        ELECTRON_RUN_AS_NODE: "1",
        RIG_SERVE_WEB: "1",
        RIG_WEB_DIR: join(appDir, "web"),
        RIG_DATA_DIR: dataDir,
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    server = child;
    let settled = false;
    const onOutput = (chunk: Buffer) => {
      for (const line of chunk.toString().split("\n")) if (line.trim()) log(line);
    };
    child.stdout?.on("data", onOutput);
    child.stderr?.on("data", onOutput);
    child.on("message", (msg: { type: string; port?: number; message?: string }) => {
      if (msg.type === "ready" && msg.port && !settled) {
        settled = true;
        resolve(msg.port);
      } else if (msg.type === "fatal" && !settled) {
        settled = true;
        reject(new Error(msg.message ?? "Rig server failed to start"));
      }
    });
    child.on("exit", (code, signal) => {
      server = null;
      log(`server exited (code ${code}, signal ${signal})`);
      if (!settled) {
        settled = true;
        reject(new Error(recentLogs.slice(-15).join("\n") || `Server exited with code ${code}`));
      } else if (!quitting) void onServerCrash(env);
    });
  });
}

async function onServerCrash(env: NodeJS.ProcessEnv) {
  const { response } = await dialog.showMessageBox({
    type: "error",
    title: "Rig",
    message: "Rig's background server stopped unexpectedly.",
    detail: recentLogs.slice(-10).join("\n"),
    buttons: ["Restart", "Quit"],
    defaultId: 0,
  });
  if (response !== 0) return app.quit();
  await boot(env);
}

let serverUrl: string | null = null;

async function boot(env: NodeJS.ProcessEnv) {
  if (isDev) return loadWhenReady(DEV_URL);
  try {
    // Reuse the running server (e.g. window reopened from the Dock on macOS).
    if (!server || !serverUrl) serverUrl = `http://127.0.0.1:${await startServer(env)}`;
    await win?.loadURL(serverUrl);
  } catch (err) {
    dialog.showErrorBox("Rig couldn't start", (err as Error).message);
    app.quit();
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });

  ipcMain.handle("rig:pick-folder", async () => {
    const opts = {
      title: "Choose a project folder",
      properties: ["openDirectory", "createDirectory"] as const,
    };
    const result = win
      ? await dialog.showOpenDialog(win, { ...opts, properties: [...opts.properties] })
      : await dialog.showOpenDialog({ ...opts, properties: [...opts.properties] });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  app.whenReady().then(async () => {
    mkdirSync(join(dataDir, "logs"), { recursive: true });
    log(`Rig desktop ${app.getVersion()} starting (${isDev ? "dev" : "packaged"})`);
    createWindow();
    const env = isDev ? process.env : await loadShellEnv();
    await boot(env);

    app.on("activate", () => {
      if (!win) {
        createWindow();
        void boot(env);
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", () => {
    quitting = true;
    server?.kill("SIGTERM");
  });
}
