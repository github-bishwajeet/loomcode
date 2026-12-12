import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

/** Opens `path` in the system file manager (Finder on macOS). */
export function revealInFileManager(path: string): Promise<void> {
  if (!existsSync(path)) {
    return Promise.reject(new Error(`Folder not found: ${path}`));
  }
  // macOS: -R selects the item in Finder (works for files and folders).
  const args =
    process.platform === "darwin"
      ? ["open", "-R", path]
      : process.platform === "win32"
        ? ["explorer.exe", "/select,", path]
        : ["xdg-open", path];
  return new Promise((resolve, reject) => {
    const [bin, ...rest] = args;
    const child = spawn(bin!, rest, { stdio: "ignore", detached: true });
    child.once("error", (err) => reject(new Error(err.message || "Couldn't open the folder.")));
    child.once("close", (code) => {
      if (code === 0 || code === null) {
        resolve();
        return;
      }
      reject(new Error("Couldn't open the folder."));
    });
    child.unref();
  });
}
