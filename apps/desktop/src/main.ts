import { type ChildProcess, fork } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { loadShellEnv } from "./shell-env";

const isDev = !app.isPackaged;
const DEV_URL = process.env.LOOM_DEV_URL ?? "http://127.0.0.1:5173";
const dataDir = process.env.LOOM_DATA_DIR ?? join(homedir(), ".loomcode");
const logFile = join(dataDir, "logs", "desktop.log");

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
Starting Loom…</div></body></html>`)}`;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 820,
    minHeight: 520,
    title: "Loom",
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

  // Links open in the real browser; the window only ever shows Loom.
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
  dialog.showErrorBox("Loom", `Could not load ${url}. Is \`bun dev\` running?`);
}

/** Starts the bundled Loom server using Electron's own Node runtime. */
function startServer(env: NodeJS.ProcessEnv): Promise<number> {
  const appDir = app.getAppPath();
  return new Promise((resolve, reject) => {
    const child = fork(join(appDir, "server", "index.mjs"), [], {
      cwd: appDir,
      env: {
        ...env,
        ELECTRON_RUN_AS_NODE: "1",
        LOOM_SERVE_WEB: "1",
        LOOM_WEB_DIR: join(appDir, "web"),
        LOOM_DATA_DIR: dataDir,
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
        reject(new Error(msg.message ?? "Loom server failed to start"));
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
    title: "Loom",
    message: "Loom's background server stopped unexpectedly.",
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
    dialog.showErrorBox("Loom couldn't start", (err as Error).message);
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

  ipcMain.handle("loom:pick-folder", async () => {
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
    log(`Loom desktop ${app.getVersion()} starting (${isDev ? "dev" : "packaged"})`);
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
