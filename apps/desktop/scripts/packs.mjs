// Splits Rig.app into a few update packs so the updater downloads only what changed.
//
// Each file belongs to one pack by path. A pack's id is a hash of its files' paths and contents, so
// an unchanged pack keeps its id from release to release and scripts/release.mjs can point at the
// copy an earlier release already published instead of uploading it again.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

/** First match wins; the last pack takes everything else. Big, rarely changing parts get their own. */
export const PACK_RULES = [
  { name: "electron", prefix: "Contents/Frameworks/Electron Framework.framework/" },
  { name: "agent", prefix: "Contents/Resources/app/node_modules/" },
  { name: "app", prefix: "" },
];

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** Every file and symlink in the bundle, sorted, with what's needed to rebuild and verify it. */
export function listBundle(appPath) {
  const out = [];
  const walk = (rel) => {
    for (const name of readdirSync(join(appPath, rel)).sort()) {
      const p = rel ? `${rel}/${name}` : name;
      const st = lstatSync(join(appPath, p));
      const pack = PACK_RULES.find((r) => p.startsWith(r.prefix)).name;
      if (st.isSymbolicLink()) out.push({ p, k: "l", t: readlinkSync(join(appPath, p)), pk: pack });
      else if (st.isDirectory()) walk(p);
      else
        out.push({
          p,
          k: "f",
          h: sha256(readFileSync(join(appPath, p))),
          s: st.size,
          x: (st.mode & 0o111) !== 0,
          pk: pack,
        });
    }
  };
  walk("");
  return out;
}

/** Writes one .tar.gz per pack into outDir. Returns the file list and pack descriptions. */
export function buildPacks(appPath, outDir) {
  const files = listBundle(appPath);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const packs = PACK_RULES.map(({ name }) => {
    const entries = files.filter((f) => f.pk === name);
    const id = sha256(
      entries.map((f) => `${f.p}\0${f.k}\0${f.h ?? f.t}\0${f.x ? 1 : 0}`).join("\n"),
    ).slice(0, 16);
    const file = `rig-${name}-${id}.tar.gz`;
    const list = join(outDir, `${name}.list`);
    writeFileSync(list, `${entries.map((f) => f.p).join("\n")}\n`);
    // COPYFILE_DISABLE keeps macOS tar from adding ._ resource-fork files.
    execFileSync(
      "tar",
      ["-czf", join(outDir, file), "--no-mac-metadata", "-C", appPath, "-T", list],
      {
        env: { ...process.env, COPYFILE_DISABLE: "1" },
      },
    );
    rmSync(list);
    const bytes = readFileSync(join(outDir, file));
    return { name, id, file, size: bytes.length, sha256: sha256(bytes) };
  });
  return { files, packs };
}
