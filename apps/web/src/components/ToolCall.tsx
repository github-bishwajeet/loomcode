import { ChevronRight, FilePen, FileText, Search, Terminal, Wrench } from "lucide-react";
import { useState } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { Highlighted, languageFor } from "../lib/highlight";
import { Diff, UnifiedDiff } from "./Diff";

type Input = Record<string, unknown>;
type Result = { isError: boolean; content: string } | undefined;

const str = (v: unknown) => (typeof v === "string" ? v : "");

function summary(name: string, input: Input, cwd: string): string {
  const rel = (p: string) => (p.startsWith(`${cwd}/`) ? p.slice(cwd.length + 1) : p);
  if (name === "Patch" && Array.isArray(input.changes)) {
    const files = (input.changes as Input[]).map((c) => rel(str(c.path)));
    return files.length === 1 ? (files[0] ?? "") : `${files.length} files`;
  }
  if (input.file_path) return rel(str(input.file_path));
  if (input.command) return str(input.command).split("\n")[0] ?? "";
  if (input.pattern) return str(input.pattern);
  if (input.url) return str(input.url);
  if (input.description) return str(input.description);
  return name;
}

function icon(name: string) {
  if (["Edit", "MultiEdit", "Write", "NotebookEdit", "Patch"].includes(name))
    return <FilePen size={14} />;
  if (name === "Read") return <FileText size={14} />;
  if (name === "Bash") return <Terminal size={14} />;
  if (["Grep", "Glob", "WebSearch"].includes(name)) return <Search size={14} />;
  return <Wrench size={14} />;
}

/** Shows what a tool will do: a diff for edits, the command for Bash, raw input otherwise. */
export function ToolPreview({ name, input }: { name: string; input: Input }) {
  if (name === "Edit") return <Diff before={str(input.old_string)} after={str(input.new_string)} />;
  if (name === "MultiEdit" && Array.isArray(input.edits))
    return (
      <div className="space-y-2">
        {(input.edits as Input[]).map((e, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: edits have no ids
          <Diff key={i} before={str(e.old_string)} after={str(e.new_string)} />
        ))}
      </div>
    );
  if (name === "Write")
    return (
      <pre className="max-h-[32rem] overflow-auto rounded-md border border-border border-l-2 border-l-emerald-600/70 bg-background p-2 font-mono text-xs leading-5 text-foreground/90">
        <Highlighted code={str(input.content)} language={languageFor(str(input.file_path))} />
      </pre>
    );
  if (name === "Patch" && Array.isArray(input.changes))
    return (
      <div className="space-y-2">
        {(input.changes as Input[]).map((c, i) => {
          const kind = str((c.kind as Input | undefined)?.type) || "update";
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: changes have no ids
            <div key={i}>
              <div className="mb-1 font-mono text-xs text-muted-foreground">
                {kind === "add" ? "New file " : kind === "delete" ? "Delete " : ""}
                {str(c.path)}
              </div>
              {kind === "delete" ? null : kind === "add" && !/^(@@|---|\+)/m.test(str(c.diff)) ? (
                <Diff before="" after={str(c.diff)} />
              ) : (
                <UnifiedDiff text={str(c.diff)} />
              )}
            </div>
          );
        })}
      </div>
    );
  if (name === "Bash")
    return (
      <pre className="overflow-x-auto rounded-md border border-border bg-background p-2 font-mono text-xs text-foreground/90">
        $ {str(input.command)}
      </pre>
    );
  return (
    <pre className="overflow-x-auto rounded-md border border-border bg-background p-2 font-mono text-xs text-muted-foreground">
      {JSON.stringify(input, null, 2)}
    </pre>
  );
}

export function ToolCall({
  name,
  input,
  result,
  cwd,
}: {
  name: string;
  input: Input;
  result: Result;
  cwd: string;
}) {
  const isEdit = ["Edit", "MultiEdit", "Write", "Patch"].includes(name);
  const [open, setOpen] = useState(isEdit);
  const state = !result ? "running" : result.isError ? "error" : "ok";

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="overflow-hidden rounded-lg border bg-card/60 transition-colors hover:bg-card"
    >
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset">
        <ChevronRight
          size={14}
          className={cn("shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
        />
        <span className="shrink-0 text-muted-foreground">{icon(name)}</span>
        <span className="shrink-0 font-medium">{name}</span>
        <span className="truncate font-mono text-2xs text-muted-foreground">
          {summary(name, input, cwd)}
        </span>
        <span
          className={cn(
            "ml-auto size-2 shrink-0 rounded-full",
            state === "running"
              ? "animate-pulse bg-sky-400"
              : state === "error"
                ? "bg-red-500"
                : "bg-emerald-500",
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-2 border-t p-2">
          <ToolPreview name={name} input={input} />
          {result && !(isEdit && !result.isError) && (
            <pre
              className={cn(
                "max-h-80 overflow-auto rounded-md bg-background p-2 font-mono text-xs whitespace-pre-wrap",
                result.isError ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {result.content || "(no output)"}
            </pre>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
