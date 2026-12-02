// Owns the dashboard's popover over ui-sdk's Popover: a small task beside its trigger (a reason for a denial, a
// name for this browser). The focus goes into it and comes back to the trigger; Escape closes it.
import * as Part from "@ui-sdk/react/popover";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A popover. `trigger` is the element that opens it (its label is `label`); the content has a title that names
 * the task for a screen reader and a person.
 */
export const Popover = ({
    trigger,
    label,
    title,
    children,
    open,
    onOpenChange,
    side = "bottom",
    align = "start",
    className,
}: {
    trigger: ComponentProps<typeof Part.PopoverTrigger>["render"];
    label: ReactNode;
    title: string;
    children: ReactNode;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    side?: "top" | "right" | "bottom" | "left";
    align?: "start" | "center" | "end";
    className?: string;
}) => (
    <Part.Popover
        {...(open === undefined ? {} : { open })}
        {...(onOpenChange === undefined ? {} : { onOpenChange })}
    >
        <Part.PopoverTrigger render={trigger}>{label}</Part.PopoverTrigger>
        <Part.PopoverContent
            side={side}
            align={align}
            sideOffset={6}
            collisionPadding={12}
            className={cn(
                "z-50 w-80 max-w-[calc(100vw-1.5rem)] origin-(--transform-origin) space-y-3 rounded-lg border border-line bg-surface p-4 text-base shadow-pop transition-[opacity,scale] duration-(--fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:opacity-0",
                className
            )}
        >
            <Part.PopoverTitle className="text-md font-medium">
                {title}
            </Part.PopoverTitle>
            {children}
        </Part.PopoverContent>
    </Part.Popover>
);

/** A control that closes the popover it is in. */
export const PopoverClose = Part.PopoverClose;
