// Owns the look of a key and of a piece of code inside a line of text.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A key as a person sees it on the keyboard. */
export const Kbd = ({
    children,
    className,
}: {
    children: ReactNode;
    className?: string;
}) => (
    <kbd
        data-slot="kbd"
        className={cn(
            "inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-line-strong bg-surface px-1 font-mono text-[11px] text-ink-2",
            className
        )}
    >
        {children}
    </kbd>
);

/**
 * A tool's name, a command, an id or a config key inside a line of text. Such a text is always code, never
 * Markdown: an underscore in a name stays an underscore.
 */
export const Code = ({
    children,
    className,
}: {
    children: ReactNode;
    className?: string;
}) => (
    <code
        className={cn(
            "rounded-sm bg-sunken px-1 py-0.5 font-mono text-[0.86em] break-words text-ink",
            className
        )}
    >
        {children}
    </code>
);
