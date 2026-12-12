#!/usr/bin/env node
// Publishes the build in apps/desktop/release as a GitHub release.
//
//   bun run package:desktop
//   node scripts/release.mjs --notes path/to/notes.md
//
// Update packs that an earlier release already published (same id = same files) are reused from
// there, so only changed packs are uploaded and the updater downloads only those. Needs the `gh`
// CLI signed in with push access, and the version's tag (vX.Y.Z) pushed first.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

// The DMG is the full download (website button, first installs, updater fallback). The Loom name
// keeps download links from before the rename working.
for (const name of [`Rig-macOS-${arch}.dmg`, `Loom-macOS-${arch}.dmg`]) {
  copyFileSync(dmg, join(upload, name));
  files.push(join(upload, name));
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
  ],
  { stdio: "inherit" },
);
rmSync(upload, { recursive: true, force: true });
