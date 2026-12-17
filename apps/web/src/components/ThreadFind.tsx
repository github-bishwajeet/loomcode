import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type FindMatch = { seq: number };

export function ThreadFindBar({
  open,
  query,
  matchIndex,
  matches,
  onQueryChange,
  onClose,
  onNext,
  onPrev,
  inputRef,
}: {
  open: boolean;
  query: string;
  matchIndex: number;
  matches: FindMatch[];
  onQueryChange: (q: string) => void;
  onClose: () => void;
  onNext: () => void;
  onPrev: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(id);
  }, [open, inputRef]);

  if (!open) return null;

  const q = query.trim();
  const total = matches.length;
  const label = !q
    ? ""
    : total === 0
      ? "No results"
      : `${Math.min(matchIndex + 1, total)}/${total}`;
  const none = Boolean(q) && total === 0;

  return (
    // biome-ignore lint/a11y/useSemanticElements: the search element is missing in older WebViews
    <div
      role="search"
      className="pointer-events-auto absolute top-14 right-4 z-30 flex items-center gap-1.5 rounded-xl border border-border/70 bg-popover/95 p-1.5 pl-2.5 shadow-xl shadow-black/20 backdrop-blur-md"
    >
      <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <Input
        ref={inputRef}
        type="search"
        value={query}
        maxLength={200}
        spellCheck={false}
        autoComplete="off"
        aria-label="Find in thread"
        placeholder="Find in thread"
        className="h-7 w-52 border-0 bg-transparent px-1.5 text-sm shadow-none focus-visible:ring-0 md:text-sm dark:bg-transparent"
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (e.shiftKey) onPrev();
            else onNext();
          }
        }}
      />
      <span
        aria-live="polite"
        className={cn(
          "min-w-14 px-1 text-center text-xs tabular-nums",
          none ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {label}
      </span>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label="Previous match"
        disabled={!q || total === 0}
        onClick={onPrev}
      >
        <ChevronUp className="size-3.5" />
      </Button>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label="Next match"
        disabled={!q || total === 0}
        onClick={onNext}
      >
        <ChevronDown className="size-3.5" />
      </Button>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label="Close find"
        onClick={onClose}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}

/** Scroll the matched turn into view and flash it. */
export function revealFindMatch(
  scroller: HTMLElement | null,
  seq: number,
  pinned?: { current: boolean },
) {
  if (!scroller) return;
  const el = scroller.querySelector<HTMLElement>(`[data-seq="${seq}"]`);
  if (!el) return;
  if (pinned) pinned.current = false;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("rig-flash");
  // Restart animation if already flashing.
  void el.offsetWidth;
  el.classList.add("rig-flash");
  window.setTimeout(() => el.classList.remove("rig-flash"), 1600);
}
