// Owns the two quiet containers: a surface that groups a block of content, and a tag that names a kind.
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * A raised block with one border. Never put a surface inside a surface: a list inside one divides its rows with
 * lines (`divide-y divide-line`).
 */
export const Surface = ({ className, ...props }: ComponentProps<"div">) => (
    <div
        data-slot="surface"
        className={cn("rounded-lg border border-line bg-surface", className)}
        {...props}
    />
);

/** A short name of a kind, such as a tier or a part of a plugin. It is not a state: a state is `State`. */
export const Tag = ({ className, ...props }: ComponentProps<"span">) => (
    <span
        data-slot="tag"
        className={cn(
            "inline-flex h-5 items-center rounded-sm border border-line px-1.5 font-mono text-xs whitespace-nowrap text-ink-2",
            className
        )}
        {...props}
    />
);
