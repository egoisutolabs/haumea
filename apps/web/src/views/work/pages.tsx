// Owns the pages of the Work list, over ui-sdk's Pagination. haumea answers a page with the cursor of the next
// one, so the address keeps the cursors a person went through: Next adds one, Previous takes one away, and each
// page is a link.
import {
    Pagination,
    PaginationItem,
    PaginationList,
    PaginationNext,
    PaginationPrevious,
} from "@ui-sdk/react/pagination";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { buttonClass } from "@/components/ui/button";
import { type Route, hrefOf } from "@/lib/route";
import { cn } from "@/lib/utils";
import { PAGE_ROWS, PAGES } from "@/views/work/filters";

const STEP = cn(
    buttonClass("secondary", "sm"),
    "data-disabled:pointer-events-none data-disabled:opacity-40"
);

/**
 * The line under the list: how much of the search the page shows, and the steps to the pages beside it. `trail`
 * are the cursors of the pages before this one, `next` the cursor of the page after it, if there is one.
 */
export const Pages = ({
    route,
    trail,
    next,
    shown,
    matched,
    busy,
}: {
    route: Route;
    trail: readonly string[];
    next: string | undefined;
    shown: number;
    matched: number;
    busy: boolean;
}) => {
    const page = trail.length + 1;
    const first = trail.length * PAGE_ROWS + 1;

    // The address of a page beside this one. A page further away has no address: its cursor is not known yet.
    const hrefOfPage = (to: number): string => {
        const cursors =
            to === page + 1 && next !== undefined
                ? [...trail, next]
                : trail.slice(0, Math.max(0, to - 1));

        return hrefOf({
            view: route.view,
            path: route.path,
            query: {
                ...route.query,
                [PAGES]: cursors.length === 0 ? undefined : cursors.join("."),
            },
        });
    };

    if (matched === 0) return null;

    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-3">
            <p aria-live="polite" className="tabular-nums">
                {page === 1 && next === undefined
                    ? `All ${matched} shown.`
                    : `${first}–${first + shown - 1} of ${matched}, newest first.`}
            </p>
            {(page > 1 || next !== undefined) && (
                <Pagination
                    aria-label="Pages of the list"
                    page={page}
                    pageCount={next === undefined ? page : page + 1}
                    getHref={hrefOfPage}
                    disabled={busy}
                >
                    <PaginationList className="flex items-center gap-2">
                        <PaginationItem>
                            <PaginationPrevious className={STEP}>
                                <ChevronLeft /> Newer
                            </PaginationPrevious>
                        </PaginationItem>
                        <PaginationItem>
                            <PaginationNext className={STEP}>
                                Older <ChevronRight />
                            </PaginationNext>
                        </PaginationItem>
                    </PaginationList>
                </Pagination>
            )}
        </div>
    );
};
