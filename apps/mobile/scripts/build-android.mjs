#!/usr/bin/env node
// Builds the Android app: Rig's web UI (apps/web, the same one the desktop app shows) bundled into
// the native shell, then a release APK.
//
//   node scripts/build-android.mjs      -> release/Rig-android-<version>.apk
//
// Needs JDK 17 and the Android SDK (defaults to Homebrew paths; override JAVA_HOME / ANDROID_HOME).
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const webRoot = join(root, "../web");
const { version } = JSON.parse(readFileSync(join(root, "app.json"), "utf8")).expo;
const env = {
  ...process.env,
  ANDROID_HOME: process.env.ANDROID_HOME ?? "/opt/homebrew/share/android-commandlinetools",
  JAVA_HOME:
    process.env.JAVA_HOME ?? "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
  CI: "1",
};
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, env, stdio: "inherit" });

// 1. The web UI with relative asset paths, so it loads from file:///android_asset/web/.
const webOut = join(root, ".web-dist");
rmSync(webOut, { recursive: true, force: true });
run("npx", ["vite", "build", "--base", "./", "--outDir", webOut, "--emptyOutDir"], webRoot);

// 2. Native project from app.json (icons, permissions, cleartext LAN traffic, version).
run("npx", ["expo", "prebuild", "--platform", "android", "--no-install"], root);
const props = join(root, "android/gradle.properties");
writeFileSync(
  props,
  readFileSync(props, "utf8").replace(
    /^org\.gradle\.jvmargs=.*$/m,
    "org.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m -Dfile.encoding=UTF-8",
  ),
);
const local = join(root, "android/local.properties");
if (!existsSync(local)) writeFileSync(local, `sdk.dir=${env.ANDROID_HOME}\n`);

// 3. Into the APK's assets.
const assets = join(root, "android/app/src/main/assets/web");
rmSync(assets, { recursive: true, force: true });
mkdirSync(dirname(assets), { recursive: true });
cpSync(webOut, assets, { recursive: true });

// 4. Release APK.
run("./gradlew", ["assembleRelease", "--console=plain"], join(root, "android"));
mkdirSync(join(root, "release"), { recursive: true });
const apk = join(root, "release", `Rig-android-${version}.apk`);
copyFileSync(join(root, "android/app/build/outputs/apk/release/app-release.apk"), apk);
console.log(`\n${apk}`);
