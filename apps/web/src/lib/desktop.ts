/** Present only when running inside the Rig desktop app (see apps/desktop/src/preload.ts). */
type RigDesktop = { platform: string; pickFolder: () => Promise<string | null> };

export const desktop: RigDesktop | undefined = (window as unknown as { rigDesktop?: RigDesktop })
  .rigDesktop;
