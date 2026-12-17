#!/usr/bin/env node
// Publishes the build in apps/desktop/release as a GitHub release.
//
//   bun run package:desktop
//   node scripts/release.mjs --notes path/to/notes.md
//
// The Claude binary isn't in the app; it gets its own release once per Claude version (see below).
// Update packs that an earlier release already published (same id = same files) are reused from
// there, so only changed packs are uploaded and the updater downloads only those. Needs the `gh`
// CLI signed in with push access, and the version's tag (vX.Y.Z) pushed first.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "github-bishwajeet/rigcode";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const release = join(root, "apps/desktop/release");

const args = process.argv.slice(2);
const notesAt = args.indexOf("--notes");
const notes = notesAt >= 0 ? resolve(args[notesAt + 1] ?? "") : null;
if (!notes || !existsSync(notes)) {
  console.error("Usage: node scripts/release.mjs --notes <notes.md>");
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(join(release, "latest.json"), "utf8"));
const { version } = manifest;
const arch = process.arch;
const dmg = join(release, `Rig-${version}-${arch}.dmg`);
if (!existsSync(dmg)) throw new Error(`Missing ${dmg}. Run bun run package:desktop first.`);

// What the newest published release already has.
let previous = null;
try {
  const res = await fetch(`https://github.com/${REPO}/releases/latest/download/latest.json`);
  if (res.ok) previous = await res.json();
} catch {}
if (previous?.version === version) throw new Error(`${version} is already the latest release`);

// The Claude binary the app downloads on first launch lives in its own release per Claude
// version (never marked latest, so the update feed keeps pointing at Rig). Published before the
// Rig release, so no published Rig can point at an archive that isn't there yet.
const runtimeDir = join(release, "runtime");
if (existsSync(join(runtimeDir, "runtime.json"))) {
  const { claude } = JSON.parse(readFileSync(join(runtimeDir, "runtime.json"), "utf8"));
  const tag = `claude-${claude.version}`;
  const asset = claude.sources[0].url.split("/").pop();
  let assets = null;
  try {
    assets = JSON.parse(
      execFileSync("gh", ["release", "view", tag, "--repo", REPO, "--json", "assets"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    ).assets.map((a) => a.name);
  } catch {}
  if (assets?.includes(asset)) console.log(`  claude    ${claude.version} already published`);
  else {
    const file = join(runtimeDir, asset);
    console.log(
      `  claude    ${claude.version} new, uploading ${(statSync(file).size / 1e6).toFixed(1)} MB`,
    );
    execFileSync(
      "gh",
      assets
        ? ["release", "upload", tag, file, "--repo", REPO]
        : [
            "release",
            "create",
            tag,
            file,
            "--repo",
            REPO,
            "--target",
            "main",
            "--latest=false",
            "--title",
            `Claude ${claude.version} for Rig`,
            "--notes",
            "The Claude binary Rig downloads the first time it opens. Not a Rig release.",
          ],
      { stdio: "inherit" },
    );
  }
}

const upload = join(release, "upload");
rmSync(upload, { recursive: true, force: true });
mkdirSync(upload);
const files = [];

manifest.packs = manifest.packs.map((p) => {
  const old = previous?.packs?.find((o) => o.name === p.name && o.id === p.id);
  if (old) {
    console.log(`  ${p.name.padEnd(9)} unchanged, reusing ${old.url}`);
    // Same files, but a rebuilt archive differs byte for byte (tar and gzip timestamps), so the
    // hash and size must be the ones of the archive actually being downloaded.
    return { ...p, file: old.file, url: old.url, size: old.size, sha256: old.sha256 };
  }
  console.log(`  ${p.name.padEnd(9)} new, uploading ${(p.size / 1e6).toFixed(1)} MB`);
  files.push(join(release, "packs", p.file));
  return p;
});

// The DMG is the full download (website button, Homebrew, first installs, updater fallback).
for (const name of [`Rig-macOS-${arch}.dmg`]) {
  copyFileSync(dmg, join(upload, name));
  files.push(join(upload, name));
}
// Optional Windows zip from a prior `RIG_PLATFORM=win32` package (or attach-windows-release.mjs).
for (const name of ["Rig-windows-x64.zip", "Rig-windows-arm64.zip"]) {
  const win = join(release, name);
  if (!existsSync(win)) continue;
  copyFileSync(win, join(upload, name));
  files.push(join(upload, name));
  console.log(`  windows  including ${name}`);
}
// The server on its own, for cloud computers (GitHub Codespaces) to download and run with Node.
const serverBundle = join(release, "..", "stage", "server", "index.mjs");
if (existsSync(serverBundle)) {
  copyFileSync(serverBundle, join(upload, "rig-server.mjs"));
  files.push(join(upload, "rig-server.mjs"));
  console.log("  server    including rig-server.mjs");
}
writeFileSync(join(upload, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
files.push(join(upload, "latest.json"));

const updateMb = manifest.packs
  .filter((p) => !previous?.packs?.some((o) => o.name === p.name && o.id === p.id))
  .reduce((n, p) => n + p.size / 1e6, 0);
console.log(
  `\nRig ${version}: updating from ${previous?.version ?? "an older version"} downloads about ${updateMb.toFixed(1)} MB`,
);

execFileSync(
  "gh",
  [
    "release",
    "create",
    `v${version}`,
    ...files,
    "--repo",
    REPO,
    "--title",
    `Rig ${version}`,
    "--notes-file",
    notes,
    "--latest",
  ],
  { stdio: "inherit" },
);
rmSync(upload, { recursive: true, force: true });
