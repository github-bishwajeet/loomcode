/** Present only when running inside the Rig desktop app (see apps/desktop/src/preload.ts). */
type RigDesktop = {
  platform: string;
  pickFolder: () => Promise<string | null>;
  /** Opens a System Settings pane: "files-and-folders", "full-disk-access" or "security". */
  openSettings?: (pane: SettingsPane) => Promise<boolean>;
  /** Opens Terminal running one of Rig's own install or sign-in commands. */
  runInTerminal?: (command: string) => Promise<boolean>;
};

export type SettingsPane = "files-and-folders" | "full-disk-access" | "security";

export const desktop: RigDesktop | undefined = (window as unknown as { rigDesktop?: RigDesktop })
  .rigDesktop;
