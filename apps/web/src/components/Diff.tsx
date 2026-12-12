import { diffLines } from "diff";

/** Line-by-line diff with red removals and green additions. */
export function Diff({ before, after }: { before: string; after: string }) {
  const parts = diffLines(before, after);
  return (
    <pre className="overflow-x-auto rounded-md border border-border bg-background py-1 font-mono text-xs leading-5">
      {parts.flatMap((part, i) =>
        part.value
          .replace(/\n$/, "")
          .split("\n")
          .map((line, j) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: static rendering of diff lines
              key={`${i}-${j}`}
              className={
                part.added
                  ? "bg-emerald-950/70 text-emerald-200"
                  : part.removed
                    ? "bg-red-950/70 text-red-200"
                    : "text-muted-foreground"
              }
            >
              <span className="inline-block w-5 pl-1 select-none">
                {part.added ? "+" : part.removed ? "-" : " "}
              </span>
              {line}
            </div>
          )),
      )}
    </pre>
  );
}

/** Renders a unified diff (as produced by git or Codex), coloring + and - lines. */
export function UnifiedDiff({ text }: { text: string }) {
  const lines = text.replace(/\n$/, "").split("\n");
  return (
    <pre className="overflow-x-auto rounded-md border border-border bg-background py-1 font-mono text-xs leading-5">
      {lines.map((line, i) => {
        const header = line.startsWith("+++") || line.startsWith("---");
        const cls = header
          ? "text-muted-foreground"
          : line.startsWith("@@")
            ? "text-sky-400/80"
            : line.startsWith("+")
              ? "bg-emerald-950/70 text-emerald-200"
              : line.startsWith("-")
                ? "bg-red-950/70 text-red-200"
                : "text-muted-foreground";
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: static rendering of diff lines
          <div key={i} className={`pl-1 ${cls}`}>
            {line || " "}
          </div>
        );
      })}
    </pre>
  );
}
