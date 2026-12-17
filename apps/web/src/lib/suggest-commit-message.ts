import type { GitFile } from "@rigcode/contracts";

/** Prefill for the commit box: thread title when useful, else a short file summary. */
export function suggestCommitMessage(
  title: string | undefined,
  files: GitFile[],
  merge?: { base: string; branch: string } | null,
): string {
  if (merge?.base) return `Merge ${merge.base} into ${merge.branch}`;
  const t = title?.trim();
  if (t && t !== "New thread") return t;
  if (!files.length) return "";
  if (files.length === 1) {
    const f = files[0]!;
    const name = f.path.split("/").pop() ?? f.path;
    if (f.kind === "added" || f.kind === "untracked") return `Add ${name}`;
    if (f.kind === "deleted") return `Delete ${name}`;
    if (f.kind === "renamed") return `Rename ${name}`;
    return `Update ${name}`;
  }
  return `Update ${files.length} files`;
}
