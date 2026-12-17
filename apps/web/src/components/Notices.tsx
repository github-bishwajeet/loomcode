import { AlertTriangle, WifiOff, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/**
 * Status notices float just below the title bar, centered over the content, instead of full-width
 * bars across the top of the window (those pushed the title bar down under the window buttons).
 */
export function NoticeStack({ children }: { children: ReactNode }) {
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-[60px] z-30 flex flex-col items-center gap-2 px-4 max-md:top-14"
      aria-live="polite"
    >
      {children}
    </div>
  );
}

/** A small pill: what's going on with the connection, and maybe one action. */
export function StatusPill({
  busy,
  children,
  action,
}: {
  busy?: boolean;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="rig-notice pointer-events-auto flex max-w-full min-w-0 items-center gap-2 rounded-full border bg-popover/90 py-1 pr-1 pl-3 text-xs text-popover-foreground shadow-lg shadow-black/10 backdrop-blur-md"
    >
      {busy ? (
        <Spinner className="size-3.5 shrink-0 text-muted-foreground" />
      ) : (
        <WifiOff className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className={cn("min-w-0 truncate py-1", !action && "pr-2")}>{children}</span>
      {action}
    </div>
  );
}

/** The action inside a {@link StatusPill}. */
export function PillButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-6 shrink-0 items-center gap-1 rounded-full bg-foreground/[0.07] px-2.5 font-medium text-foreground transition-colors hover:bg-foreground/[0.12] focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&_svg]:size-3"
    >
      {children}
    </button>
  );
}

const DISMISSED = "rig.dismissedNotices";

function dismissed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DISMISSED) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/**
 * Setup problems the server found ("git: not found — brew install git"). A card with the problem
 * and its fix; closing one hides it until the message changes.
 */
export function ServerWarnings({ warnings }: { warnings: string[] }) {
  const [hidden, setHidden] = useState(dismissed);
  const shown = warnings.filter((w) => !hidden.has(w));
  if (!shown.length) return null;
  const close = (w: string) => {
    const next = new Set(hidden).add(w);
    // Only remember messages the server still sends, so the list can't grow forever.
    const keep = [...next].filter((x) => warnings.includes(x));
    localStorage.setItem(DISMISSED, JSON.stringify(keep));
    setHidden(next);
  };
  return (
    <>
      {shown.map((w) => {
        const [head, fix] = w.split(" — ");
        const colon = (head ?? "").indexOf(": ");
        const title = colon > 0 ? head?.slice(0, colon) : null;
        const detail = colon > 0 ? head?.slice(colon + 2) : head;
        return (
          <div
            key={w}
            role="alert"
            className="rig-notice pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl border bg-popover/95 p-3 text-popover-foreground shadow-lg shadow-black/10 backdrop-blur-md"
          >
            <span className="mt-px flex size-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1 text-xs leading-relaxed">
              {title && <div className="text-[13px] font-medium text-foreground">{title}</div>}
              <div className="text-muted-foreground">{detail}</div>
              {fix && (
                <code className="mt-1.5 block w-fit max-w-full truncate rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground/80">
                  {fix}
                </code>
              )}
            </div>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => close(w)}
              className="-mt-0.5 -mr-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        );
      })}
    </>
  );
}
