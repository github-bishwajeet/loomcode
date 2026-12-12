// Bundles the Electron main + preload scripts into dist/.
import { build } from "esbuild";

const outdir = process.argv[2] ?? "dist";
await build({
  entryPoints: { main: "src/main.ts", preload: "src/preload.ts" },
  outdir,
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
  logLevel: "warning",
});
console.log(`desktop: built main + preload → ${outdir}`);
