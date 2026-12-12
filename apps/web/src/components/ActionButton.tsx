import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** A small Git action with a tooltip that says what it does, or why it's unavailable. */
export function ActionButton(props: {
  icon: ReactNode;
  label: string;
  why: string;
  busy: boolean;
  disabled: boolean;
  primary?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* The span keeps the tooltip working while the button is disabled. */}
        <span className="min-w-0">
          <Button
            size="xs"
            variant={props.primary ? "default" : "outline"}
            disabled={props.disabled}
            onClick={props.onClick}
            className="max-w-full"
          >
            {props.busy ? <Spinner /> : props.icon}
            <span className="truncate">{props.label}</span>
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{props.why}</TooltipContent>
    </Tooltip>
  );
}
