import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNarrow } from "@/lib/narrow";
import { cn } from "@/lib/utils";
import { set } from "../../store";

/** Opens the sidebar drawer in the phone layout; renders nothing on wider screens. */
export function MenuButton({ className }: { className?: string }) {
  const narrow = useNarrow();
  if (!narrow) return null;
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Open sidebar"
      onClick={() => set({ drawerOpen: true })}
      className={cn("-ml-1.5 shrink-0 text-muted-foreground", className)}
    >
      <Menu />
    </Button>
  );
}
