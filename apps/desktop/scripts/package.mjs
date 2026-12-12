// Builds a standalone desktop app: release/Loom-<platform>-<arch>/Loom.app (+ .dmg on macOS).
//
//   stage/
//     main.cjs, preload.cjs        Electron main process
//     server/index.mjs             Loom server + Agent SDK, bundled into one file
//     web/                         built UI
//     node_modules/@anthropic-ai/claude-agent-sdk-<platform>-<arch>/   bundled Claude binary
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { packager } from "@electron/packager";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(here, "..");
const root = resolve(desktopDir, "../..");
const serverDir = join(root, "apps/server");
const webDir = join(root, "apps/web");
const stage = join(desktopDir, "stage");
const release = join(desktopDir, "release");
const { platform, arch } = process;

const pkg = JSON.parse(readFileSync(join(desktopDir, "package.json"), "utf8"));
const electronVersion = JSON.parse(
  readFileSync(join(desktopDir, "node_modules/electron/package.json"), "utf8"),
).version;

const step = (s) => console.log(`\n▸ ${s}`);
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: "inherit" });

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

step("Building web UI");
run("bun", ["run", "build"], webDir);
cpSync(join(webDir, "dist"), join(stage, "web"), { recursive: true });

step("Bundling server");
await build({
  entryPoints: [join(serverDir, "src/index.ts")],
  outfile: join(stage, "server/index.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  // Some bundled deps are CommonJS and call require(); give ESM a require().
  banner: {
    js: 'import { createRequire as __loomRequire } from "node:module"; const require = __loomRequire(import.meta.url);',
  },
  logLevel: "warning",
});

step("Bundling Electron main + preload");
run("node", ["scripts/build.mjs", stage], desktopDir);

step(`Copying Claude binary for ${platform}-${arch}`);
const sdkName = `@anthropic-ai/claude-agent-sdk-${platform}-${arch}`;
const serverRequire = createRequire(
  join(realpathSync(join(serverDir, "node_modules/@anthropic-ai/claude-agent-sdk")), "sdk.mjs"),
);
const binaryPkgDir = dirname(serverRequire.resolve(`${sdkName}/package.json`));
cpSync(realpathSync(binaryPkgDir), join(stage, "node_modules", sdkName), {
  recursive: true,
  dereference: true,
});

writeFileSync(
  join(stage, "package.json"),
  JSON.stringify(
    { name: "loom", productName: "Loom", version: pkg.version, main: "main.cjs", private: true },
    null,
    2,
  ),
);

let icon;
if (platform === "darwin") {
  step("Generating app icon");
  icon = makeMacIcon(join(webDir, "public/icon.svg"), join(desktopDir, "build"));
}

step(`Packaging with Electron ${electronVersion}`);
rmSync(release, { recursive: true, force: true });
const [outDir] = await packager({
  dir: stage,
  out: release,
  name: "Loom",
  executableName: "Loom",
  appBundleId: "dev.loomcode.app",
  appCategoryType: "public.app-category.developer-tools",
  appVersion: pkg.version,
  electronVersion,
  platform,
  arch,
  icon,
  asar: false, // the Claude binary must be a real file on disk to be executed
  prune: false, // stage/ already contains exactly what we need
  overwrite: true,
  derefSymlinks: true,
  quiet: true,
});

if (platform === "darwin") {
  step("Signing (ad-hoc) and creating DMG");
  const appPath = join(outDir, "Loom.app");
  // Ad-hoc signature so macOS on Apple Silicon will run it; not notarized.
  run("codesign", ["--force", "--deep", "--sign", "-", appPath]);
  const dmg = join(release, `Loom-${pkg.version}-${arch}.dmg`);
  run("hdiutil", [
    "create",
    "-volname",
    "Loom",
    "-srcfolder",
    appPath,
    "-ov",
    "-format",
    "UDZO",
    "-quiet",
    dmg,
  ]);
  console.log(`\n✔ App: ${appPath}\n✔ DMG: ${dmg}`);
} else {
  console.log(`\n✔ App: ${outDir}`);
}

function makeMacIcon(svg, buildDir) {
  const iconset = join(buildDir, "icon.iconset");
  rmSync(buildDir, { recursive: true, force: true });
  mkdirSync(iconset, { recursive: true });
  // Quick Look renders SVG to a 1024px PNG without extra dependencies.
  run("qlmanage", ["-t", "-s", "1024", "-o", buildDir, svg]);
  const png = join(buildDir, "icon.svg.png");
  if (!existsSync(png)) return undefined;
  for (const size of [16, 32, 128, 256, 512]) {
    run("sips", [
      "-z",
      `${size}`,
      `${size}`,
      png,
      "--out",
      join(iconset, `icon_${size}x${size}.png`),
    ]);
    run("sips", [
      "-z",
      `${size * 2}`,
      `${size * 2}`,
      png,
      "--out",
      join(iconset, `icon_${size}x${size}@2x.png`),
    ]);
  }
  const icns = join(buildDir, "icon.icns");
  run("iconutil", ["-c", "icns", iconset, "-o", icns]);
  return icns;
}
