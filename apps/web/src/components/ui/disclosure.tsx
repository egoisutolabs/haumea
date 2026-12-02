// Owns the dashboard's disclosure over ui-sdk's Collapsible: one line that opens what is one level below it.
import * as Part from "@ui-sdk/react/collapsible";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A line that a person opens to read the detail under it. Closed, the detail is not in the page; the browser's
 * own find still reaches it with `findable`.
 */
export const Disclosure = ({
    summary,
    children,
    defaultOpen = false,
    open,
    onOpenChange,
    className,
    summaryClassName,
    aside,
    findable = false,
}: {
    /** What the line says. */
    summary: ReactNode;
    children: ReactNode;
    defaultOpen?: boolean;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    className?: string;
    summaryClassName?: string;
    /** A control beside the line that is not part of the trigger, such as a copy button. */
    aside?: ReactNode;
    findable?: boolean;
}) => (
    <Part.Collapsible
        defaultOpen={defaultOpen}
        {...(open === undefined ? {} : { open })}
        {...(onOpenChange === undefined ? {} : { onOpenChange })}
        className={cn("min-w-0", className)}
    >
        <div className="flex min-w-0 items-center gap-1">
            <Part.CollapsibleTrigger
                className={cn(
                    "group flex min-w-0 flex-1 items-center gap-1.5 rounded-sm py-1 text-left text-sm text-ink-2 transition-colors hover:text-ink",
                    summaryClassName
                )}
            >
                <ChevronRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-ink-3 transition-[rotate] duration-(--fast) group-data-open:rotate-90"
                />
                {summary}
            </Part.CollapsibleTrigger>
            {aside}
        </div>
        <Part.CollapsiblePanel
            hiddenUntilFound={findable}
            className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-(--base) data-starting-style:h-0 data-ending-style:h-0"
        >
            {children}
        </Part.CollapsiblePanel>
    </Part.Collapsible>
);
