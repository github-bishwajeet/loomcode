import type { ProviderId } from "@rigcode/contracts";
import { Check, Clipboard, SquareTerminal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { request } from "../../lib/connection";
import { desktop } from "../../lib/desktop";
import { showToast } from "../../store";
import { IconButton } from "../IconButton";

/** A setup command: opens Terminal and auto-runs when possible, else copy. */
export function FixCommand({
  text,
  providerId,
}: {
  text: string;
  providerId?: ProviderId;
}) {
  const [copied, setCopied] = useState(false);
  const canTerminal =
    (desktop?.platform === "darwin" && Boolean(desktop.runInTerminal)) || Boolean(providerId);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      showToast("Couldn't copy. Select the text instead.");
    }
  };

  const runTerminal = async () => {
    if (desktop?.runInTerminal) {
      const ok = await desktop.runInTerminal(text);
      if (ok) {
        showToast("Opened Terminal — come back when it finishes.");
        return;
      }
    }
    if (providerId) {
      try {
        await request({ type: "providers.runInTerminal", providerId, which: "fix" });
        showToast("Opened Terminal — come back when it finishes.");
      } catch (err) {
        showToast((err as Error).message);
      }
      return;
    }
    showToast("Couldn't open Terminal.");
  };

  const label = /login|auth login|logout/i.test(text) ? "Sign in" : "Run in Terminal";

  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1 font-mono text-xs text-foreground/80 select-all">
        {text}
      </code>
      {canTerminal ? (
        <Button variant="outline" size="xs" onClick={() => void runTerminal()} className="shrink-0">
          <SquareTerminal /> {label}
        </Button>
      ) : (
        <IconButton label={copied ? "Copied" : "Copy command"} size="icon-xs" onClick={copy}>
          {copied ? <Check className="text-emerald-400" /> : <Clipboard />}
        </IconButton>
      )}
    </div>
  );
}
