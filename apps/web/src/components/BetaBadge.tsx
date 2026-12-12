import { cn } from "@/lib/utils";

/** Tiny brand label marking this build as beta — sits on the wordmark baseline. */
export function BetaBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "relative top-[0.25em] shrink-0 text-[7px] font-medium tracking-[0.14em] text-muted-foreground/70 uppercase",
        className,
      )}
    >
      Beta
    </span>
  );
}
