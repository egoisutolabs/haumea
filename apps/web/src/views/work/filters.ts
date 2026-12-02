// Owns the filters of the Work list as the address holds them, and the search they ask haumea for. The address
// is the one state of the list: a reload, Back and a copied link show the same rows.
import { type FindQuery } from "@/lib/api";
import { oneOf, type Route } from "@/lib/route";

/** Which work the list shows, by who acts next or by its end. `all` is the open work, then the ended. */
export const WORK_STATES = [
    "all",
    "person",
    "worker",
    "event",
    "ended",
    "failed",
] as const;

export type WorkState = (typeof WORK_STATES)[number];

export const STATE_LABELS: Record<WorkState, string> = {
    all: "All",
    person: "Needs a person",
    worker: "Agent works",
    event: "Waits",
    ended: "Ended",
    failed: "Failed",
};

/** How far back the list goes, by the last change of the work. */
export const SINCE = [
    { value: "any", label: "Any time", ms: Number.POSITIVE_INFINITY },
    { value: "1h", label: "Last hour", ms: 3_600_000 },
    { value: "24h", label: "Last 24 hours", ms: 86_400_000 },
    { value: "7d", label: "Last 7 days", ms: 604_800_000 },
    { value: "30d", label: "Last 30 days", ms: 2_592_000_000 },
] as const;

/** How ended work came out, for the filter that shows with the ended work. */
export const OUTCOMES = [
    "completed",
    "failed",
    "stopped",
    "dropped",
    "revoked",
] as const;

/** How many rows one page of the list holds. */
export const PAGE_ROWS = 50;

/** The keys of the address that are filters of the list: what a saved view keeps, and what "clear" removes. */
export const FILTER_KEYS = [
    "q",
    "state",
    "outcome",
    "source",
    "person",
    "since",
] as const;

/** The key of the address that holds the pages a person went through: the cursor of each, joined by dots. */
export const PAGES = "after";

/** The filters of the list, read from the address. */
export interface Filters {
    words: string;
    state: WorkState;
    outcome: string;
    source: string;
    person: string;
    since: (typeof SINCE)[number];
    /** The cursors of the pages before this one, oldest first. Empty on the first page. */
    trail: string[];
}

export const filtersOf = (query: Route["query"]): Filters => {
    const state = oneOf(WORK_STATES, query["state"] ?? "", "all");

    return {
        words: (query["q"] ?? "").trim(),
        state,
        // Only ended work has an outcome.
        outcome: state === "ended" ? (query["outcome"] ?? "") : "",
        source: query["source"] ?? "",
        person: query["person"] ?? "",
        since:
            SINCE.find((entry) => entry.value === query["since"]) ?? SINCE[0],
        trail: (query[PAGES] ?? "").split(".").filter(Boolean),
    };
};

/** Whether any filter narrows the list. */
export const isFiltered = (filters: Filters): boolean =>
    filters.words !== "" ||
    filters.state !== "all" ||
    filters.outcome !== "" ||
    filters.source !== "" ||
    filters.person !== "" ||
    filters.since.value !== "any";

// The start of a stretch of time moves with the clock: it is cut to the minute, so the same search is asked
// for again and not a new one each second.
const MINUTE = 60_000;

/** What the filters ask haumea for. `now` is the time of the page, in epoch milliseconds. */
export const findQueryOf = (filters: Filters, now: number): FindQuery => ({
    q: filters.words,
    state: filters.state === "all" ? undefined : filters.state,
    outcome: filters.outcome,
    source: filters.source,
    person: filters.person,
    since: Number.isFinite(filters.since.ms)
        ? Math.floor((now - filters.since.ms) / MINUTE) * MINUTE
        : undefined,
    cursor: filters.trail.at(-1),
    limit: PAGE_ROWS,
});

/** The filters of an address alone: without the selection, the open step and the page. */
export const filterQuery = (query: Route["query"]): Record<string, string> =>
    Object.fromEntries(
        FILTER_KEYS.flatMap((key) => {
            const value = query[key];

            return value === undefined || value === "" ? [] : [[key, value]];
        })
    );
