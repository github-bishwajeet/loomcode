import { Check, Clipboard, SquareTerminal } from "lucide-react";
import { useState } from "react";
import { desktop } from "../../lib/desktop";
import { showToast } from "../../store";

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
      <code className="min-w-0 flex-1 truncate rounded bg-neutral-900 px-2 py-1 font-mono text-xs text-neutral-300 select-all">
        {text}
      </code>
      <button
        type="button"
        title="Copy, then run it in Terminal"
        aria-label="Copy command"
        onClick={copy}
        className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
      >
        {copied ? <Check size={13} className="text-emerald-400" /> : <Clipboard size={13} />}
      </button>
      {canRun && (
        <button
          type="button"
          onClick={runIt}
          className="flex shrink-0 items-center gap-1 rounded-md border border-neutral-700 px-2 py-0.5 text-xs text-neutral-200 hover:bg-neutral-800"
        >
          <SquareTerminal size={12} /> Run in Terminal
        </button>
      )}
    </div>
  );
}
