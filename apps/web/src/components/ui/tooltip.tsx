// Owns the dashboard's tooltip over ui-sdk's Tooltip: a short plain text beside a control, on hover and on
// keyboard focus.
import * as Part from "@ui-sdk/react/tooltip";
import type { ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Shows `text` beside its trigger. `render` is the trigger's element; without it the trigger is a span the
 * keyboard reaches. Only plain text: a tooltip cannot hold a control.
 */
export const Tooltip = ({
    text,
    children,
    className,
    render,
    side = "top",
}: {
    text: ReactNode;
    children?: ReactNode;
    className?: string;
    render?: ReactElement;
    side?: "top" | "right" | "bottom" | "left";
}) => (
    <Part.Tooltip delay={250}>
        <Part.TooltipTrigger
            render={render ?? <span tabIndex={0} />}
            {...(className === undefined ? {} : { className })}
        >
            {children}
        </Part.TooltipTrigger>
        {/* A span, so a hint is valid inside a paragraph. */}
        <Part.TooltipContent
            render={<span />}
            side={side}
            sideOffset={6}
            className={cn(
                "block max-w-xs origin-(--transform-origin) rounded-md bg-ink px-2 py-1 text-xs leading-snug break-words text-canvas transition-[opacity,scale] duration-(--fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:opacity-0"
            )}
        >
            {text}
        </Part.TooltipContent>
    </Part.Tooltip>
);
