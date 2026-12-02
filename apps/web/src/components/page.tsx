// Owns the frame every view shares: one column with a title, the one primary action of the page, and titled
// sections under it.
import { type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The column of a view. `reading` is for a page a person reads and decides on; `list` is wider, for rows. */
export const Page = ({
    children,
    width = "reading",
    className,
}: {
    children: ReactNode;
    width?: "reading" | "list";
    className?: string;
}) => (
    <div
        className={cn(
            "mx-auto w-full space-y-8 px-4 pt-6 pb-16 sm:px-8 sm:pt-8",
            width === "reading" ? "max-w-3xl" : "max-w-5xl",
            className
        )}
    >
        {children}
    </div>
);

/** The title of a page, one line under it, and the page's one primary action at the right. */
export const PageHeader = ({
    title,
    description,
    action,
    children,
}: {
    title: string;
    description?: ReactNode;
    /** The primary action, such as `<Button variant="primary">`. A page has one. */
    action?: ReactNode;
    /** What stands under the title line, such as the tabs of the page. */
    children?: ReactNode;
}) => (
    <header className="space-y-4">
        <div className="flex items-start justify-between gap-x-4 gap-y-3 max-sm:flex-wrap">
            <div className="min-w-0 flex-1 space-y-1">
                <h1 className="text-xl font-semibold">{title}</h1>
                {description !== undefined && (
                    <p className="max-w-measure text-base text-ink-2">
                        {description}
                    </p>
                )}
            </div>
            {action !== undefined && (
                <div className="flex shrink-0 items-center gap-2">{action}</div>
            )}
        </div>
        {children}
    </header>
);

/**
 * A titled part of a page. The title names its part in the ink, at the weight of a name: a person finds the part
 * by it. `aside` stands at the right of the title, such as a count or a link to more.
 */
export const Section = ({
    title,
    aside,
    children,
    id,
    className,
}: {
    title: string;
    aside?: ReactNode;
    children: ReactNode;
    id?: string;
    className?: string;
}) => (
    <section
        id={id}
        tabIndex={id === undefined ? undefined : -1}
        aria-label={title}
        className={cn("scroll-mt-6 space-y-2 outline-none", className)}
    >
        <div className="flex items-baseline justify-between gap-3 border-b border-line pb-1.5">
            <h2 className="text-sm font-medium text-ink">{title}</h2>
            {aside !== undefined && (
                <div className="text-xs text-ink-3">{aside}</div>
            )}
        </div>
        {children}
    </section>
);
