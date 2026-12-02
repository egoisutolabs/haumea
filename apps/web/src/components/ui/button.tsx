// Owns the dashboard's button: four intents and three sizes over ui-sdk's Button, which keeps a disabled button
// reachable and reports a press that still runs.
import { Button as Part } from "@ui-sdk/react/button";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import type { StyledProps } from "./props";

/** What the button is for. `primary` is the one action of its place, in the accent. `danger` ends or removes. */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

/** `icon` and `icon-sm` are square, for one icon with an `aria-label`. */
export type ButtonSize = "sm" | "md" | "icon" | "icon-sm";

const BASE =
    "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border font-medium whitespace-nowrap select-none transition-[background-color,border-color,color,scale] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45 data-pending:cursor-progress [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0";

const VARIANTS: Record<ButtonVariant, string> = {
    primary:
        "border-transparent bg-signal text-signal-ink hover:bg-[color-mix(in_oklch,var(--signal),var(--ink)_12%)]",
    secondary:
        "border-line-strong bg-surface text-ink hover:bg-sunken aria-expanded:bg-sunken",
    ghost: "border-transparent text-ink-2 hover:bg-hover hover:text-ink aria-expanded:bg-hover",
    danger: "border-line-strong bg-surface text-fault hover:border-fault hover:bg-fault-soft",
};

const SIZES: Record<ButtonSize, string> = {
    sm: "h-7 px-2.5 text-sm",
    md: "h-8 px-3 text-base",
    icon: "size-8",
    "icon-sm": "size-7 [&_svg]:size-3.5",
};

/** The classes of a button, for a link that looks like one. */
export const buttonClass = (
    variant: ButtonVariant = "secondary",
    size: ButtonSize = "md"
): string => cn(BASE, VARIANTS[variant], SIZES[size]);

/** A button. Without a variant it is the quiet `secondary`: a page has one `primary`. */
export const Button = ({
    className,
    variant = "secondary",
    size = "md",
    type = "button",
    ...props
}: StyledProps<ComponentProps<typeof Part>> & {
    variant?: ButtonVariant;
    size?: ButtonSize;
}) => (
    <Part
        type={type}
        data-variant={variant}
        className={cn(buttonClass(variant, size), className)}
        {...props}
    />
);
