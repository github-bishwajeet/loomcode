import { useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * Dialog with a scrolling body and a pinned footer. Without onClose it can't be dismissed
 * (Escape and clicks outside are ignored), for steps the user has to finish or skip explicitly.
 */
export function Modal({
  title,
  onClose,
  children,
  footer,
  width = "sm:max-w-xl",
}: {
  title: string;
  onClose?: () => void;
  children: React.ReactNode;
  /** Stays in view while the body scrolls. */
  footer?: React.ReactNode;
  width?: string;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose?.()}>
      <DialogContent
        showCloseButton={!!onClose}
        onEscapeKeyDown={(e) => !onClose && e.preventDefault()}
        onInteractOutside={(e) => !onClose && e.preventDefault()}
        className={cn("flex max-h-[calc(100%-3rem)] flex-col gap-0 overflow-hidden p-0", width)}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{title}</DialogDescription>
        <div className="min-h-0 overflow-y-auto">{children}</div>
        {footer && (
          <div className="flex shrink-0 items-center gap-3 border-t bg-muted/30 px-6 py-3">
            {footer}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Calls `fn` now and every `ms` while `active`, and again whenever the window regains focus
 *  (the user coming back from Terminal or System Settings). Never overlaps runs. */
export function usePoll(fn: () => Promise<unknown>, ms: number, active: boolean) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!active) return;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        await fnRef.current();
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = setInterval(tick, ms);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [ms, active]);
}
