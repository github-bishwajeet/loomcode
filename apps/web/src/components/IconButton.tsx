import type * as React from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** A ghost icon button with a tooltip that doubles as its accessible name. */
export function IconButton({
  label,
  size = "icon-sm",
  variant = "ghost",
  side,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "size"> & {
  label: string;
  size?: "icon" | "icon-sm" | "icon-xs";
  side?: "top" | "right" | "bottom" | "left";
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button aria-label={label} size={size} variant={variant} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}
