import { ChevronLeft, ChevronRight, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import type { MediaItem } from "../lib/media";

type GalleryApi = {
  items: MediaItem[];
  open: (id: string) => void;
};

const GalleryContext = createContext<GalleryApi>({
  items: [],
  open: () => {},
});

export function useMediaGallery() {
  return useContext(GalleryContext);
}

export function MediaGalleryProvider({
  items,
  children,
}: {
  items: MediaItem[];
  children: ReactNode;
}) {
  const [index, setIndex] = useState<number | null>(null);

  const open = useCallback(
    (id: string) => {
      const i = items.findIndex((x) => x.id === id);
      if (i >= 0) setIndex(i);
    },
    [items],
  );

  const api = useMemo(() => ({ items, open }), [items, open]);

  return (
    <GalleryContext.Provider value={api}>
      {children}
      {index !== null && items[index] && (
        <MediaLightbox
          items={items}
          index={index}
          onIndex={setIndex}
          onClose={() => setIndex(null)}
        />
      )}
    </GalleryContext.Provider>
  );
}

/** 3-column equal tiles; click opens the thread lightbox. */
export function MediaGrid({ items, className }: { items: MediaItem[]; className?: string }) {
  const { open, items: gallery } = useMediaGallery();
  if (!items.length) return null;
  return (
    <div className={cn("mt-2 grid grid-cols-3 gap-2", className)}>
      {items.map((item) => {
        const id = gallery.some((g) => g.id === item.id) ? item.id : gallery[0]?.id;
        return (
          <button
            key={item.id}
            type="button"
            title={item.label}
            className="aspect-square w-full overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            onClick={() => id && open(item.id)}
          >
            <img src={item.url} alt={item.label} className="size-full object-contain" />
          </button>
        );
      })}
    </div>
  );
}

function MediaLightbox({
  items,
  index,
  onIndex,
  onClose,
}: {
  items: MediaItem[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const item = items[index]!;
  const total = items.length;
  const prev = () => onIndex((index - 1 + total) % total);
  const next = () => onIndex((index + 1) % total);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") onIndex((index - 1 + total) % total);
      if (e.key === "ArrowRight") onIndex((index + 1) % total);
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [index, total, onClose, onIndex]);

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex flex-col bg-black/92"
      role="dialog"
      aria-modal
      aria-label="Media preview"
    >
      <div className="flex items-center justify-between px-3 py-2 text-white/80">
        <span className="tabular-nums text-sm">
          {index + 1} / {total}
        </span>
        <button
          type="button"
          title="Close"
          className="rounded-md p-2 hover:bg-white/10 hover:text-white"
          onClick={onClose}
        >
          <X className="size-5" />
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-14 pb-6">
        {total > 1 && (
          <button
            type="button"
            title="Previous"
            className="absolute left-2 rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white"
            onClick={prev}
          >
            <ChevronLeft className="size-8" />
          </button>
        )}
        <img
          src={item.url}
          alt={item.label}
          className="max-h-full max-w-full object-contain"
          onClick={(e) => e.stopPropagation()}
        />
        {total > 1 && (
          <button
            type="button"
            title="Next"
            className="absolute right-2 rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white"
            onClick={next}
          >
            <ChevronRight className="size-8" />
          </button>
        )}
      </div>

      <div className="truncate px-4 pb-3 text-center text-xs text-white/50">{item.label}</div>
    </div>,
    document.body,
  );
}
