import { useEffect, useRef } from "react";

/** Centered dialog over a dimmed app. Escape calls onClose when it's given. */
export function Modal({
  title,
  onClose,
  children,
  footer,
  width = "max-w-xl",
}: {
  title: string;
  onClose?: () => void;
  children: React.ReactNode;
  /** Stays in view while the body scrolls. */
  footer?: React.ReactNode;
  width?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`flex max-h-full w-full ${width} flex-col overflow-hidden rounded-xl border border-neutral-800 bg-neutral-950 shadow-2xl outline-none`}
      >
        <div className="min-h-0 overflow-y-auto">{children}</div>
        {footer && (
          <div className="flex shrink-0 items-center gap-3 border-t border-neutral-800 px-6 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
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
