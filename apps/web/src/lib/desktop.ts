/** Present only when running inside the Loom desktop app (see apps/desktop/src/preload.ts). */
type LoomDesktop = { platform: string; pickFolder: () => Promise<string | null> };

export const desktop: LoomDesktop | undefined = (window as unknown as { loomDesktop?: LoomDesktop })
  .loomDesktop;
