// The search of Work in the operator's dashboard: every Ticket, open and ended, by words, state, Source, person
// and time, one page at a time. A list of the newest ended Tickets alone cannot find last month's work: this read
// goes through all of them. It only reads.
import { Buffer } from "node:buffer";
import { Effect } from "effect";
import type { Ticket } from "../../core/models/ticket.ts";
import type { ActivityCursor, Store } from "../../core/ports.ts";
import { ticketActivityAt } from "../../store/activity.ts";
import { badRequest, type Refused } from "../route.ts";
import type { TicketRow } from "../views.ts";

/**
 * Which work a search shows: every piece, the open ones by who acts next, the ended ones, or what failed: open
 * work that waits because something went wrong, and ended work whose outcome is `failed`. A failed piece of work
 * is also in `person` or in `ended`: `failed` is a second look at the same list.
 */
export const FIND_STATES = [
    "all",
    "person",
    "worker",
    "event",
    "ended",
    "failed",
] as const;

export type FindState = (typeof FIND_STATES)[number];

/** How many rows one page holds when the request names no `limit`, and the most it can ask for. */
export const PAGE_ROWS = 50;

export const PAGE_MOST = 200;

/** How many Tickets one read of the store takes while a search goes through a stretch of time. */
const BATCH = 500;

/** Where a page starts: after the row with this place in the order. */
interface Cursor {
    readonly rank: number;
    readonly at: number;
    readonly id: string;
}

/** What a request asks for, decoded. */
export interface FindQuery {
    /** The words, in lower case: a row has every one of them. */
    readonly words: ReadonlyArray<string>;
    readonly state: FindState;
    /** The id of a Source, or nothing for every Source. */
    readonly source: string | undefined;
    /** The id of the person or sender who asked, or nothing for everyone. */
    readonly person: string | undefined;
    /** How the work ended, such as `failed`: only ended work has an outcome. */
    readonly outcome: string | undefined;
    /** The work changed at or after this time, in epoch milliseconds. */
    readonly since: number | undefined;
    /** The work changed at or before this time. */
    readonly until: number | undefined;
    /** The place of the last row of the page before. Nothing for the first page. */
    readonly after: Cursor | undefined;
    readonly limit: number;
}

const isState = (value: string): value is FindState =>
    FIND_STATES.some((state) => state === value);

/** A time of the query: epoch milliseconds, or an ISO time. */
const timeOf = (name: string, written: string | null) => {
    if (written === null || written === "") return Effect.succeed(undefined);

    const at = /^\d+$/.test(written) ? Number(written) : Date.parse(written);

    return Number.isFinite(at)
        ? Effect.succeed(at)
        : Effect.fail(
              badRequest(
                  `The query's ${name} must be a time: epoch milliseconds, or an ISO time such as 2026-12-01T10:00:00Z.`
              )
          );
};

const encodeCursor = (cursor: Cursor): string =>
    Buffer.from(JSON.stringify([cursor.rank, cursor.at, cursor.id])).toString(
        "base64url"
    );

const NOT_A_CURSOR =
    "The query's cursor is not one this list gave: take `next` of the page before.";

const cursorOf = (written: string | null) => {
    if (written === null || written === "") return Effect.succeed(undefined);

    return Effect.try({
        try: (): Cursor => {
            const read: unknown = JSON.parse(
                Buffer.from(written, "base64url").toString("utf8")
            );

            if (!Array.isArray(read)) throw new Error("no cursor");

            const [rank, at, id]: ReadonlyArray<unknown> = read;

            if (
                typeof rank !== "number" ||
                typeof at !== "number" ||
                typeof id !== "string"
            )
                throw new Error("no cursor");

            return { rank, at, id };
        },
        catch: () => badRequest(NOT_A_CURSOR),
    });
};

/** A value of the query that names one thing. Absent and empty both mean: no filter. */
const named = (query: URLSearchParams, key: string): string | undefined =>
    query.get(key) || undefined;

/** The query of a request, decoded. A value that does not fit is a bad request that names it. */
export const findQuery = (
    query: URLSearchParams
): Effect.Effect<FindQuery, Refused> =>
    Effect.gen(function* () {
        const state = query.get("state") ?? "all";

        if (!isState(state))
            return yield* badRequest(
                `The query's state must be one of: ${FIND_STATES.join(", ")}.`
            );

        const asked = query.get("limit");

        const limit =
            asked === null || asked === "" ? PAGE_ROWS : Number(asked);

        if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_MOST)
            return yield* badRequest(
                `The query's limit must be a whole number from 1 to ${PAGE_MOST}.`
            );

        return {
            words: (query.get("q") ?? "")
                .toLowerCase()
                .split(/\s+/)
                .filter(Boolean),
            state,
            limit,
            source: named(query, "source"),
            person: named(query, "person"),
            outcome: named(query, "outcome"),
            since: yield* timeOf("since", query.get("since")),
            until: yield* timeOf("until", query.get("until")),
            after: yield* cursorOf(query.get("cursor")),
        };
    });

/**
 * Whether the Ticket has every word: in its title, the request in the person's words, who asked, its id, its
 * Source, its Threads or any of its Reports.
 */
export const hasWords = (
    ticket: Ticket,
    words: ReadonlyArray<string>
): boolean => {
    if (words.length === 0) return true;

    const text = [
        ticket.title,
        ticket.mandate.evidence ?? "",
        ticket.mandate.actor.name ?? "",
        ticket.mandate.actor.id,
        ticket.id,
        ticket.mandate.basis.source,
        ...ticket.threads,
        ...ticket.reports.map((report) => report.text),
    ]
        .join("\n")
        .toLowerCase();

    return words.every((word) => text.includes(word));
};

/** Whether the Ticket is inside the query's Source, person, outcome, time and words: every filter but the state. */
const within = (ticket: Ticket, query: FindQuery): boolean => {
    const at = ticketActivityAt(ticket);

    return (
        (query.source === undefined ||
            ticket.mandate.basis.source === query.source) &&
        (query.person === undefined ||
            ticket.mandate.actor.id === query.person) &&
        (query.outcome === undefined ||
            ticket.ended?.outcome === query.outcome) &&
        (query.since === undefined || at >= query.since) &&
        (query.until === undefined || at <= query.until) &&
        hasWords(ticket, query.words)
    );
};

// Who must act comes first: a person, then an agent, then an event; the ended work is last.
const RANKS = { person: 0, worker: 1, event: 2, none: 3 } as const;

const ENDED_RANK = 4;

const stateOf = (rank: number): FindState =>
    rank === 0
        ? "person"
        : rank === 1
          ? "worker"
          : rank === ENDED_RANK
            ? "ended"
            : "event";

/** One Ticket with its place in the order: by who acts next, then the newest change first, then its id. */
interface Placed {
    readonly ticket: Ticket;
    readonly place: Cursor;
}

const inOrder = (left: Cursor, right: Cursor): number =>
    left.rank - right.rank ||
    right.at - left.at ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

/** The answer of a search: one page, where the next one starts, and how many pieces of work each state has. */
export interface FoundPage {
    readonly rows: ReadonlyArray<TicketRow>;
    /** The cursor of the next page. Absent on the last one. */
    readonly next?: string;
    /** How many pieces of work the search matches in each state, with its other filters. */
    readonly counts: Readonly<Record<FindState, number>>;
}

/**
 * Every ended Ticket inside the Source, the person and the time of the query, the newest first. The Store pages
 * through the ended work only (`endedPage`), with those filters in its own read: no open Ticket is read here, and
 * none of another Source or person. The words and the outcome are checked on what comes back.
 */
const endedIn = (store: Store["Service"], query: FindQuery) =>
    Effect.gen(function* () {
        const found: Ticket[] = [];
        let before: ActivityCursor | undefined;

        for (;;) {
            const batch = yield* store.endedPage(before, BATCH, {
                source: query.source,
                actor: query.person,
                since: query.since,
                until: query.until,
            });

            const last = batch.at(-1);

            found.push(...batch);

            if (last === undefined || batch.length < BATCH) return found;

            before = { at: ticketActivityAt(last), id: last.id };
        }
    });

/**
 * One page of the search. `rowsOf` makes the rows of Tickets (it reads who acts next for each): the search asks
 * it for the open Tickets, which are few, and for the ended ones of the page alone.
 */
export const findTickets = (
    store: Store["Service"],
    rowsOf: (
        tickets: Effect.Effect<ReadonlyArray<Ticket>>
    ) => Effect.Effect<ReadonlyArray<TicketRow>>,
    query: FindQuery
): Effect.Effect<FoundPage> =>
    Effect.gen(function* () {
        const openTickets = (yield* store.openTickets).filter((ticket) =>
            within(ticket, query)
        );

        const openRows = new Map(
            (yield* rowsOf(Effect.succeed(openTickets))).map(
                (row) => [row.id, row] as const
            )
        );

        const placed: Placed[] = [
            ...openTickets.map((ticket) => ({
                ticket,
                place: {
                    rank: RANKS[openRows.get(ticket.id)?.waiting.on ?? "none"],
                    at: ticketActivityAt(ticket),
                    id: ticket.id,
                },
            })),
            ...(yield* endedIn(store, query))
                .filter((ticket) => within(ticket, query))
                .map((ticket) => ({
                    ticket,
                    place: {
                        rank: ENDED_RANK,
                        at: ticketActivityAt(ticket),
                        id: ticket.id,
                    },
                })),
        ].sort((left, right) => inOrder(left.place, right.place));

        /** Something went wrong with it: its row says so while it is open, its outcome when it ended. */
        const failed = ({ ticket }: Placed): boolean =>
            ticket.ended?.outcome === "failed" ||
            openRows.get(ticket.id)?.reason?.group === "failed";

        const counts: Record<FindState, number> = {
            all: placed.length,
            person: 0,
            worker: 0,
            event: 0,
            ended: 0,
            failed: placed.filter(failed).length,
        };

        for (const { place } of placed) counts[stateOf(place.rank)] += 1;

        const { after } = query;

        const rest = placed.filter(
            (entry) =>
                (query.state === "all" ||
                    (query.state === "failed"
                        ? failed(entry)
                        : stateOf(entry.place.rank) === query.state)) &&
                (after === undefined || inOrder(entry.place, after) > 0)
        );

        const page = rest.slice(0, query.limit);
        const last = page.at(-1);

        const endedRows = new Map(
            (yield* rowsOf(
                Effect.succeed(
                    page.flatMap(({ ticket }) =>
                        openRows.has(ticket.id) ? [] : [ticket]
                    )
                )
            )).map((row) => [row.id, row] as const)
        );

        const rows = page.flatMap(({ ticket }) => {
            const row = openRows.get(ticket.id) ?? endedRows.get(ticket.id);

            return row === undefined ? [] : [row];
        });

        return rest.length > page.length && last !== undefined
            ? { rows, counts, next: encodeCursor(last.place) }
            : { rows, counts };
    });

/** Who asked for work, and from where: what the filters of the list offer. */
export interface Facets {
    readonly sources: ReadonlyArray<string>;
    readonly people: ReadonlyArray<{
        readonly id: string;
        readonly name: string;
    }>;
}

/** The Sources and the people of every Ticket, each one time, by name. */
export const facetsOf = (tickets: ReadonlyArray<Ticket>): Facets => {
    const people = new Map<string, string>();

    for (const { mandate } of tickets)
        people.set(mandate.actor.id, mandate.actor.name ?? mandate.actor.id);

    return {
        sources: [
            ...new Set(tickets.map((ticket) => ticket.mandate.basis.source)),
        ].sort(),
        people: [...people]
            .map(([id, name]) => ({ id, name }))
            .sort((left, right) => left.name.localeCompare(right.name)),
    };
};
