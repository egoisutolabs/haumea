// Owns the dashboard's toolbar over ui-sdk's Toolbar: a group of actions that is one tab stop, with the arrow
// keys between them.
import * as Part from "@ui-sdk/react/toolbar";
import type { ComponentProps } from "react";
import { type ButtonSize, type ButtonVariant, buttonClass } from "./button";
import { cn } from "@/lib/utils";
import type { StyledProps } from "./props";

/** A row of actions. Name it with `aria-label`. */
export const Toolbar = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.Toolbar>>) => (
    <Part.Toolbar
        className={cn("flex flex-wrap items-center gap-1.5", className)}
        {...props}
    />
);

/** One action of a toolbar, with the look of a button. */
export const ToolbarButton = ({
    className,
    variant = "secondary",
    size = "md",
    ...props
}: StyledProps<ComponentProps<typeof Part.ToolbarButton>> & {
    variant?: ButtonVariant;
    size?: ButtonSize;
}) => (
    <Part.ToolbarButton
        className={cn(buttonClass(variant, size), className)}
        {...props}
    />
);

/** A link among the actions of a toolbar. */
export const ToolbarLink = ({
    className,
    variant = "ghost",
    size = "md",
    ...props
}: StyledProps<ComponentProps<typeof Part.ToolbarLink>> & {
    variant?: ButtonVariant;
    size?: ButtonSize;
}) => (
    <Part.ToolbarLink
        className={cn(buttonClass(variant, size), className)}
        {...props}
    />
);

/** A line between two sets of actions. */
export const ToolbarSeparator = ({ className }: { className?: string }) => (
    <Part.ToolbarSeparator className={cn("mx-1 h-5 w-px bg-line", className)} />
);
