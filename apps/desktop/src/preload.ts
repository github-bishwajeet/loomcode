import { contextBridge, ipcRenderer } from "electron";

/** The only desktop capabilities exposed to the web UI. */
contextBridge.exposeInMainWorld("loomDesktop", {
  platform: process.platform,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("loom:pick-folder"),
});
