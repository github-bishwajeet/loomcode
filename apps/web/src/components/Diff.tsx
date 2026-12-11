import { diffLines } from "diff";

/** Line-by-line diff with red removals and green additions. */
export function Diff({ before, after }: { before: string; after: string }) {
  const parts = diffLines(before, after);
  return (
    <pre className="overflow-x-auto rounded-md border border-neutral-800 bg-neutral-950 py-1 font-mono text-xs leading-5">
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
                    : "text-neutral-500"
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
