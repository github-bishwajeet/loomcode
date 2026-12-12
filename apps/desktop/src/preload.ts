import { contextBridge, ipcRenderer } from "electron";

/** The only desktop capabilities exposed to the web UI. */
contextBridge.exposeInMainWorld("rigDesktop", {
  platform: process.platform,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("rig:pick-folder"),
});
