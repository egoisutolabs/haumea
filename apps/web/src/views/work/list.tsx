// Owns the list of Work: every piece of work, open and ended, found by haumea itself: a search across both, and
// filters by state, outcome, Source, person and time, one page at a time. Each filter and the page live in the
// address, so a reload and a copied link show the same list; a saved view is such an address under a name.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { MessageSquarePlus } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { FilterBar, SearchFilter } from "@/components/filter-bar";
import { EmptyState, FirstRead } from "@/components/list-states";
import { buttonClass } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Count, Segmented } from "@/components/ui/tabs";
import { OptionList } from "@/components/option-list";
import { WorkPreview } from "@/components/work/preview";
import { WorkOption } from "@/components/work-row";
import { api, type FoundPage, type TicketRow } from "@/lib/api";
import { type Route, href, hrefOf, navigate, useRoute } from "@/lib/route";
import { PHONE, useMedia, WIDE } from "@/lib/use-media";
import { stateWord } from "@/lib/words/states";
import {
    filterQuery,
    type Filters,
    filtersOf,
    findQueryOf,
    isFiltered,
    OUTCOMES,
    PAGES,
    SINCE,
    STATE_LABELS,
    WORK_STATES,
    type WorkState,
} from "@/views/work/filters";
import { Pages } from "@/views/work/pages";
import { SavedViews } from "@/views/work/saved-views";

/** What the list says when no work matches, or when there is none at all. */
const Nothing = ({ filters }: { filters: Filters }) =>
    isFiltered(filters) ? (
        <EmptyState
            title="No work matches"
            action={
                <a href={href("work")} className={buttonClass("secondary")}>
                    Clear the search and the filters
                </a>
            }
        >
            Nothing in{" "}
            {filters.state === "all"
                ? "the open and the ended work"
                : "this state"}{" "}
            fits these filters. The search reads every piece of work haumea
            keeps: its title, the request, the person, the Source and its
            Reports.
        </EmptyState>
    ) : (
        <EmptyState
            title="No work yet"
            action={
                <a href={href("ask")} className={buttonClass("primary")}>
                    <MessageSquarePlus /> New request
                </a>
            }
        >
            A piece of work opens when haumea accepts a request or an event.
            Each one shows here, open and ended, with its state and its latest
            Report.
        </EmptyState>
    );

/** Sets one filter in the address. A new filter starts at the first page again. */
const setFilter = (route: Route, key: string, value: string): void =>
    navigate({
        view: route.view,
        path: route.path,
        query: {
            ...route.query,
            [key]: value === "" ? undefined : value,
            [PAGES]: undefined,
        },
    });

/** The state of the work: a row of choices, or one select where a row of five does not fit (a phone). */
const StateFilter = ({
    filters,
    counts,
    onChange,
}: {
    filters: Filters;
    counts: FoundPage["counts"] | undefined;
    onChange: (state: WorkState) => void;
}) => {
    const phone = useMedia(PHONE);

    if (phone)
        return (
            <Select
                aria-label="State"
                value={filters.state}
                onValueChange={onChange}
                className="w-full"
                options={WORK_STATES.map((state) => ({
                    value: state,
                    label:
                        counts === undefined
                            ? STATE_LABELS[state]
                            : `${STATE_LABELS[state]} · ${counts[state] ?? 0}`,
                }))}
            />
        );

    return (
        <Segmented
            aria-label="State"
            value={filters.state}
            onValueChange={onChange}
            options={WORK_STATES.map((state) => ({
                value: state,
                label: (
                    <>
                        {STATE_LABELS[state]}
                        {counts !== undefined && (
                            <Count>{counts[state] ?? 0}</Count>
                        )}
                    </>
                ),
            }))}
        />
    );
};

/**
 * The keys of the list: `j` and `k`, or the arrows, go to the next and the previous row. Beside the list the
 * work of the row shows at once; where the list stands alone the row takes the focus, and Enter opens it.
 */
const useRowKeys = (
    rows: readonly TicketRow[],
    selected: string | undefined,
    route: Route
) => {
    const wide = useMedia(WIDE);

    // `j` and `k` work in the list too, where the arrow keys are the list's own.
    const letters = () =>
        document.activeElement?.closest(
            "[role=treegrid], [role=menu], [data-slot=timeline], [role=radiogroup]"
        ) === null &&
        (document.activeElement?.closest("[role=listbox]") === null ||
            document.activeElement
                ?.closest("[data-slot=row], [role=option]")
                ?.closest("[aria-label=Work]") !== null);

    const move = (by: 1 | -1) => {
        // The row that has the focus: a row of a plain list holds its link, a row of the listbox is the link.
        const active = document.activeElement;

        const focused = (
            active?.closest("[data-work]") ??
            (active?.matches("[role=option]") === true
                ? active.querySelector("[data-work]")
                : null)
        )?.getAttribute("data-work");

        const at = rows.findIndex((row) => row.id === (selected ?? focused));

        const next =
            rows[
                at < 0
                    ? by === 1
                        ? 0
                        : rows.length - 1
                    : Math.min(rows.length - 1, Math.max(0, at + by))
            ];

        if (next === undefined) return;

        const link = document
            .querySelector<HTMLElement>(`[data-work="${CSS.escape(next.id)}"]`)
            ?.closest<HTMLElement>("a, [role=option]");

        if (wide && selected !== undefined)
            navigate(
                { view: "work", path: [next.id], query: route.query },
                true
            );
        else link?.focus();

        link?.scrollIntoView?.({ block: "nearest" });
    };

    const some = rows.length > 0 ? true : null;
    // The list is one tab stop: inside it the arrow keys move between the rows, as `j` and `k` do.

    const onArrow = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

        event.preventDefault();
        event.stopPropagation();
        move(event.key === "ArrowDown" ? 1 : -1);
    };

    useShortcut(some && "j", () => move(1), {
        description: "Go to the next work of the list",
        repeat: true,
        when: letters,
    });
    useShortcut(some && "k", () => move(-1), {
        description: "Go to the previous work of the list",
        repeat: true,
        when: letters,
    });
    // Outside the list (the page has the focus) the arrows move as well.

    const outside = () =>
        letters() && document.activeElement?.closest("[role=listbox]") === null;

    useShortcut(some && "down", () => move(1), {
        repeat: true,
        when: outside,
    });
    useShortcut(some && "up", () => move(-1), { repeat: true, when: outside });
    useShortcut(
        wide && selected !== undefined ? "enter" : null,
        () =>
            navigate({
                view: "work",
                path: [selected ?? ""],
                query: { ...route.query, view: "page" },
            }),
        {
            description: "Open the selected work as a full page",
            // Enter on a button or a link is that control's own.
            when: () =>
                document.activeElement === document.body ||
                document.activeElement?.closest("[data-work]") !== null,
        }
    );

    return onArrow;
};

/**
 * The list. `selected` is the work whose detail stands beside it. A row keeps the list's filters in its link, so
 * closing the detail comes back to the same list.
 */
export const WorkList = ({ selected }: { selected?: string | undefined }) => {
    const route = useRoute();
    const filters = filtersOf(route.query);
    const asked = findQueryOf(filters, Date.now());

    const found = useQuery({
        queryKey: ["tickets", "find", asked],
        queryFn: () => api.findTickets(asked),
        // A search goes through every piece of work: it is asked for less often than the plain first page.
        refetchInterval:
            isFiltered(filters) || filters.trail.length > 0 ? 8000 : 3000,
        placeholderData: keepPreviousData,
    });

    const facets = useQuery({
        queryKey: ["tickets", "facets"],
        queryFn: api.ticketFacets,
        staleTime: 60_000,
    });

    const rows = found.data?.rows ?? [];
    const sources = facets.data?.sources ?? [];
    const people = facets.data?.people ?? [];

    const onArrow = useRowKeys(rows, selected, route);

    // A link that was opened directly shows its row: the selected work is brought into sight one time.
    const shown = useRef<string | undefined>(undefined);

    useEffect(() => {
        if (
            selected === undefined ||
            shown.current === selected ||
            !rows.some((row) => row.id === selected)
        )
            return;

        shown.current = selected;
        document
            .querySelector(`[data-work="${CSS.escape(selected)}"]`)
            ?.closest("a, [role=option]")
            ?.scrollIntoView?.({ block: "nearest" });
    }, [selected, rows]);

    return (
        <div className="space-y-4">
            <FilterBar>
                <SearchFilter
                    label="Search the work"
                    placeholder={
                        selected === undefined
                            ? "Search open and ended work"
                            : "Search all work"
                    }
                    resets={PAGES}
                    {...(selected === undefined
                        ? {}
                        : { className: "basis-full sm:max-w-none" })}
                />
                {sources.length > 1 && (
                    <Select
                        aria-label="Source"
                        value={filters.source}
                        onValueChange={(next) =>
                            setFilter(route, "source", next)
                        }
                        options={[
                            { value: "", label: "Every Source" },
                            ...sources.map((source) => ({
                                value: source,
                                label: source,
                            })),
                        ]}
                    />
                )}
                {people.length > 1 && (
                    <Select
                        aria-label="Asked by"
                        value={filters.person}
                        onValueChange={(next) =>
                            setFilter(route, "person", next)
                        }
                        options={[
                            { value: "", label: "Anyone" },
                            ...people.map((person) => ({
                                value: person.id,
                                label: person.name,
                            })),
                        ]}
                    />
                )}
                <Select
                    aria-label="Time"
                    value={filters.since.value}
                    onValueChange={(next) =>
                        setFilter(route, "since", next === "any" ? "" : next)
                    }
                    options={SINCE}
                />
                <span className="flex-1 max-sm:hidden" />
                <SavedViews current={filterQuery(route.query)} />
            </FilterBar>
            <div className="flex flex-wrap items-center gap-2">
                <StateFilter
                    filters={filters}
                    counts={found.data?.counts}
                    onChange={(next) =>
                        navigate({
                            view: route.view,
                            path: route.path,
                            query: {
                                ...route.query,
                                state: next === "all" ? undefined : next,
                                outcome: undefined,
                                [PAGES]: undefined,
                            },
                        })
                    }
                />
                {filters.state === "ended" && (
                    <Select
                        aria-label="Outcome"
                        value={filters.outcome}
                        onValueChange={(next) =>
                            setFilter(route, "outcome", next)
                        }
                        options={[
                            { value: "", label: "Any outcome" },
                            ...OUTCOMES.map((outcome) => ({
                                value: outcome,
                                label: stateWord("ended", outcome),
                            })),
                        ]}
                    />
                )}
            </div>

            {found.data === undefined ? (
                <FirstRead what="the work" query={found} />
            ) : rows.length === 0 ? (
                <Nothing filters={filters} />
            ) : (
                // One tab stop: the arrow keys move between the rows, Enter opens one.
                <div onKeyDownCapture={onArrow}>
                    <OptionList
                        label="Work"
                        value={selected}
                        onChoose={() => undefined}
                        className="min-w-0 outline-none"
                    >
                        {rows.map((row) => (
                            <WorkOption
                                key={row.id}
                                row={row}
                                selected={row.id === selected}
                                href={hrefOf({
                                    view: "work",
                                    path: [row.id],
                                    query: { ...route.query, step: undefined },
                                })}
                                preview={(title) => (
                                    <WorkPreview id={row.id}>
                                        {title}
                                    </WorkPreview>
                                )}
                            />
                        ))}
                    </OptionList>
                </div>
            )}

            {found.data !== undefined && (
                <Pages
                    route={route}
                    trail={filters.trail}
                    next={found.data.next}
                    shown={rows.length}
                    matched={found.data.counts[filters.state] ?? 0}
                    busy={found.isPlaceholderData}
                />
            )}
        </div>
    );
};
