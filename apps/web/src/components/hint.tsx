// Owns the hint of a word: the technical name or the whole sentence behind a plain label, on hover and on
// keyboard focus.
import { type ReactElement, type ReactNode } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * Shows `text` as a hint of its children. The trigger is a span the keyboard reaches; pass `render` when the
 * trigger is a control of its own, such as a link.
 */
export const Hint = ({
    text,
    children,
    className,
    render,
    side,
}: {
    text: ReactNode;
    children: ReactNode;
    className?: string;
    render?: ReactElement;
    side?: "top" | "right" | "bottom" | "left";
}) => (
    <Tooltip
        text={text}
        className={cn("rounded-sm", className)}
        {...(render === undefined ? {} : { render })}
        {...(side === undefined ? {} : { side })}
    >
        {children}
    </Tooltip>
);
