import { contextBridge, ipcRenderer } from "electron";

/** The only desktop capabilities exposed to the web UI. */
contextBridge.exposeInMainWorld("rigDesktop", {
  platform: process.platform,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("rig:pick-folder"),
  openSettings: (pane: string): Promise<boolean> => ipcRenderer.invoke("rig:open-settings", pane),
  runInTerminal: (command: string): Promise<boolean> =>
    ipcRenderer.invoke("rig:run-in-terminal", command),
});
