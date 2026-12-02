// Owns what a list shows in place of its rows: the skeleton of a first read, the one line of a read that failed
// with Retry, and the line or the block of an empty list that says what will show there.
import { type ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { Orbit } from "@/components/shell/brand";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { readProblem } from "@/lib/api/request";
import { cn } from "@/lib/utils";

export { Code } from "@/components/ui/kbd";

/** The parts of a query that a failed read needs. */
export interface FailedRead {
    isError: boolean;
    error: Error | null;
    isFetching: boolean;
    refetch: () => Promise<object>;
}

/** One line for a read that failed: what could not be read, why in a sentence, and a Retry button. */
export const ReadFailed = ({
    what,
    query,
    className,
}: {
    /** What the read is for, as the end of "Could not read …": "the Tickets". */
    what: string;
    query: FailedRead;
    className?: string;
}) => (
    <div
        role="alert"
        className={cn(
            "flex flex-wrap items-center gap-x-3 gap-y-2 border-l-2 border-fault py-1 pl-3 text-sm text-ink-2",
            className
        )}
    >
        <span className="min-w-0 flex-1">
            Could not read {what}. {readProblem(query.error)}
        </span>
        <Button
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
        >
            <RotateCw /> Retry
        </Button>
    </div>
);

/**
 * What stands in for a list whose first read has no answer yet: the skeleton while the read runs, the failure
 * line when it failed.
 */
export const FirstRead = ({
    what,
    query,
    children,
    className,
}: {
    what: string;
    query: FailedRead;
    /** The skeleton of the list. Without one, three rows. */
    children?: ReactNode;
    className?: string;
}) =>
    query.isError ? (
        <ReadFailed what={what} query={query} className={className} />
    ) : (
        <div
            aria-busy="true"
            aria-label={`Reading ${what}`}
            className={className}
        >
            {children ?? <Rows />}
        </div>
    );

/** The skeleton of a list of rows. */
export const Rows = ({ count = 3 }: { count?: number }) => (
    <div className="space-y-2 py-2">
        {Array.from({ length: count }, (_, row) => (
            <Skeleton key={row} className="h-9 w-full" />
        ))}
    </div>
);

/** One line for an empty list: what will show there and, where there is one, the action that makes it happen. */
export const EmptyLine = ({
    children,
    className,
}: {
    children: ReactNode;
    className?: string;
}) => <p className={cn("py-2 text-sm text-ink-3", className)}>{children}</p>;

/** The block of an empty page: what the page will hold, and the action that fills it. */
export const EmptyState = ({
    title,
    children,
    action,
    className,
}: {
    title: string;
    children: ReactNode;
    action?: ReactNode;
    className?: string;
}) => (
    <div className={cn("max-w-md space-y-3 py-10", className)}>
        <Orbit />
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-base text-ink-2">{children}</p>
        {action !== undefined && <div className="pt-1">{action}</div>}
    </div>
);

/** A link inside a line of text, to a place of the dashboard. */
export const InlineLink = ({
    href,
    children,
    className,
}: {
    href: string;
    children: ReactNode;
    className?: string;
}) => (
    <a
        href={href}
        className={cn(
            "rounded-sm font-medium text-ink underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-ink",
            className
        )}
    >
        {children}
    </a>
);
