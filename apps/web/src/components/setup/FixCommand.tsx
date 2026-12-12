import { Check, Clipboard, SquareTerminal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { desktop } from "../../lib/desktop";
import { showToast } from "../../store";
import { IconButton } from "../IconButton";

/** A command that fixes something, with Copy and (in the Mac app) Run in Terminal. */
export function FixCommand({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const canRun = desktop?.platform === "darwin" && desktop.runInTerminal;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      showToast("Couldn't copy. Select the text instead.");
    }
  };

  const runIt = async () => {
    const ok = await desktop?.runInTerminal?.(text);
    if (!ok) showToast("Couldn't open Terminal. Copy the command and run it there instead.");
  };

  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1 font-mono text-xs text-foreground/80 select-all">
        {text}
      </code>
      <IconButton label={copied ? "Copied" : "Copy command"} size="icon-xs" onClick={copy}>
        {copied ? <Check className="text-emerald-400" /> : <Clipboard />}
      </IconButton>
      {canRun && (
        <Button variant="outline" size="xs" onClick={runIt} className="shrink-0">
          <SquareTerminal /> Run in Terminal
        </Button>
      )}
    </div>
  );
}
