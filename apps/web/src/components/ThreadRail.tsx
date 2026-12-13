import { useEffect, useState, type MouseEvent, type RefObject } from "react";
import { cn } from "@/lib/utils";

export type RailMark = {
  seq: number;
  /** Truncated user prompt for tooltip / aria. */
  label: string;
  /** Optional assistant reply preview shown on hover. */
  preview?: string;
};

function pct(index: number, count: number) {
  if (count <= 1) return 0;
  return (Math.max(0, Math.min(index, count - 1)) / (count - 1)) * 100;
}

function indexAtPointer(itemCount: number, railTop: number, railHeight: number, y: number) {
  if (itemCount <= 0 || railHeight <= 0) return null;
  if (itemCount === 1) return 0;
  const t = Math.max(0, Math.min(1, (y - railTop) / railHeight));
  return Math.max(0, Math.min(itemCount - 1, Math.round(t * (itemCount - 1))));
}

/**
 * T3-style turn minimap in the left gutter: one mark per user message.
 * Hover reveals the rail; click (or scrub) jumps to that turn.
 */
export function ThreadRail({
  marks,
  scrollerRef,
  onNavigate,
}: {
  marks: RailMark[];
  scrollerRef: RefObject<HTMLDivElement | null>;
  onNavigate?: () => void;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const root = scrollerRef.current;
    if (!root || !marks.length) return;

    const sync = () => {
      const mid = root.scrollTop + root.clientHeight * 0.28;
      let best: number | null = null;
      let bestDist = Infinity;
      const rootRect = root.getBoundingClientRect();
      for (const m of marks) {
        const el = root.querySelector<HTMLElement>(`[data-seq="${m.seq}"]`);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const y = root.scrollTop + (rect.top - rootRect.top);
        const dist = Math.abs(y - mid);
        if (dist < bestDist) {
          bestDist = dist;
          best = m.seq;
        }
      }
      setActive(best);
    };

    sync();
    root.addEventListener("scroll", sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(root);
    return () => {
      root.removeEventListener("scroll", sync);
      ro.disconnect();
    };
  }, [marks, scrollerRef]);

  if (marks.length < 2) return null;

  const jumpToIndex = (i: number) => {
    const mark = marks[i];
    if (!mark) return;
    const root = scrollerRef.current;
    const el = root?.querySelector<HTMLElement>(`[data-seq="${mark.seq}"]`);
    if (!el) return;
    onNavigate?.();
    el.scrollIntoView({ block: "start", behavior: "smooth" });
    setActive(mark.seq);
  };

  const pickFromPointer = (e: MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return indexAtPointer(marks.length, rect.top, rect.height, e.clientY);
  };

  const activeIndex = active === null ? null : marks.findIndex((m) => m.seq === active);
  const hoverMark = hover !== null ? marks[hover] : null;
  const hoverTop = hover !== null ? pct(hover, marks.length) : 0;

  return (
    <nav
      aria-label="Jump to turn"
      className={cn(
        "group/rail pointer-events-none absolute inset-y-0 left-0 z-20 w-14",
        "opacity-0 transition-opacity duration-150",
        "hover:opacity-100 focus-within:opacity-100",
        "[@media(pointer:fine)]:block",
      )}
    >
      <div
        role="slider"
        aria-valuemin={0}
        aria-valuemax={marks.length - 1}
        aria-valuenow={activeIndex ?? 0}
        aria-label="Thread turns"
        tabIndex={0}
        className="pointer-events-auto relative mx-2 h-full select-none py-14 outline-none"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const i = pickFromPointer(e);
          setHover(i);
        }}
        onClick={(e) => {
          const i = pickFromPointer(e);
          if (i !== null) jumpToIndex(i);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            jumpToIndex(Math.min(marks.length - 1, (activeIndex ?? -1) + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            jumpToIndex(Math.max(0, (activeIndex ?? marks.length) - 1));
          } else if (e.key === "Home") {
            e.preventDefault();
            jumpToIndex(0);
          } else if (e.key === "End") {
            e.preventDefault();
            jumpToIndex(marks.length - 1);
          } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (hover !== null) jumpToIndex(hover);
            else if (activeIndex !== null) jumpToIndex(activeIndex);
          }
        }}
      >
        <div className="relative h-full w-full">
          {marks.map((m, i) => {
            const dist =
              activeIndex === null ? null : Math.abs(i - activeIndex);
            return (
              <span
                key={m.seq}
                aria-hidden
                className={cn(
                  "pointer-events-none absolute left-0 h-0.5 w-5 origin-left -translate-y-1/2 rounded-full transition-transform duration-150",
                  "after:absolute after:inset-0 after:rounded-full after:bg-foreground/55 after:opacity-0 after:transition-opacity after:duration-150",
                  dist === 0 && "after:opacity-100",
                  dist === 0
                    ? "scale-x-100 bg-muted-foreground/60"
                    : dist === 1
                      ? "scale-x-[0.667] bg-muted-foreground/25"
                      : dist === 2
                        ? "scale-x-[0.417] bg-muted-foreground/25"
                        : "scale-x-[0.333] bg-muted-foreground/25",
                  hover === i && "bg-muted-foreground/50",
                )}
                style={{ top: `${pct(i, marks.length)}%` }}
              />
            );
          })}

          {hoverMark && (
            <span
              className="pointer-events-none absolute left-7 z-30 w-72 -translate-y-1/2"
              style={{ top: `${hoverTop}%` }}
            >
              <span className="block rounded-xl border border-border/60 bg-popover/95 p-3 text-left text-popover-foreground shadow-xl shadow-black/25 backdrop-blur-md">
                <span className="block max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium leading-5">
                  {hoverMark.label || "User message"}
                </span>
                {hoverMark.preview ? (
                  <span className="mt-1 line-clamp-3 text-sm leading-5 text-muted-foreground">
                    {hoverMark.preview}
                  </span>
                ) : null}
              </span>
            </span>
          )}
        </div>
      </div>
    </nav>
  );
}
