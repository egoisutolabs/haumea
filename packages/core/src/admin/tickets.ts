// The Tickets in the operator's dashboard: the lists and the search of Work, one Ticket for its page, and what a
// person does to a Ticket (`EngineForPeople`): stop it, retry it, ask for its status, add a note, mark a call
// with an unknown outcome as checked. The reads change nothing.
import { Clock, Effect, Layer, Schema } from "effect";
import { Approvals } from "../core/approvals.ts";
import { Engine, type EngineForPeople } from "../core/engine.ts";
import { isOpen, type Ticket, unsettledCalls } from "../core/models/ticket.ts";
import { Store } from "../core/ports.ts";
import { waitingOf } from "../core/stage.ts";
import { Activities } from "../executor/activity.ts";
import { workFacts } from "./person/known.ts";
import { waitReason } from "./person/reason.ts";
import { bodyOf, optionalBodyOf, outcome, routesOn } from "./route.ts";
import { ticketDetails } from "./tickets/detail.ts";
import { facetsOf, findQuery, findTickets } from "./tickets/find.ts";
import { ticketRow } from "./views.ts";

/** How many ended Tickets one answer holds, and the most a request can ask for with `limit`. */
const ENDED_SHOWN = 100;

const ENDED_MOST = 1000;

/** The most characters of the newest request in a row. */
const REQUEST_CHARS = 300;

/**
 * How many ended Tickets an answer holds when the request names no `limit`, or one that is no number: an older
 * page asks for none.
 */
export const endedLimit = (asked: string | null): number => {
    const limit = Number(asked ?? "");

    return Number.isInteger(limit) && limit > 0
        ? Math.min(limit, ENDED_MOST)
        : ENDED_SHOWN;
};

/**
 * Make the rows of some Tickets: each with who acts next and what its agent does now. No view reads every
 * Ticket as rows: the open ones, the newest ended ones, or one page of a search.
 */
export const ticketRows = Effect.gen(function* () {
    const approvals = yield* Approvals;
    const activities = yield* Activities;
    const store = yield* Store;
    const facts = yield* workFacts;

    /** The words of the newest request of work that took more than one. */
    const lastRequest = (ticket: Ticket) => {
        const requests = (ticket.inputs ?? []).filter(
            (input) => input.kind === "trigger" && input.context !== true
        );

        const last = requests.at(-1);

        return requests.length < 2 || last === undefined
            ? Effect.succeed(undefined)
            : Effect.map(store.trigger(last.id), (trigger) =>
                  trigger?.text.slice(0, REQUEST_CHARS)
              );
    };

    return (tickets: Effect.Effect<ReadonlyArray<Ticket>>) =>
        Effect.gen(function* () {
            const pending = yield* approvals.pending;
            const now = yield* Clock.currentTimeMillis;

            return yield* Effect.forEach(yield* tickets, (ticket) =>
                Effect.gen(function* () {
                    // The calls are read only for work that waits for a person, or has a call nobody
                    // checked: that is the work whose row must say why.
                    const asks =
                        unsettledCalls(ticket).length > 0 ||
                        (isOpen(ticket) &&
                            waitingOf(ticket, pending).on === "person");

                    return ticketRow(
                        ticket,
                        pending,
                        yield* activities.get(ticket.id),
                        {
                            reason: asks
                                ? waitReason(
                                      ticket,
                                      pending,
                                      now,
                                      yield* facts.knownOf(ticket)
                                  )
                                : undefined,
                            lastRequest: yield* lastRequest(ticket),
                        }
                    );
                })
            );
        });
});

const Stop = Schema.Struct({ reason: Schema.optionalKey(Schema.String) });

const Note = Schema.Struct({ text: Schema.String });

/** The routes, for a dashboard that listens on `port`. */
export const ticketRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const store = yield* Store;
            const engine: EngineForPeople = yield* Engine;
            const rowsOf = yield* ticketRows;
            const ticketDetail = yield* ticketDetails;
            const route = routesOn(port);

            const id = (query: URLSearchParams) => query.get("id") ?? "";

            return Layer.mergeAll(
                route("GET", "/api/tickets", (query) =>
                    rowsOf(
                        (query.get("state") ?? "open") === "ended"
                            ? store.recentEnded(endedLimit(query.get("limit")))
                            : store.openTickets
                    )
                ),
                // The search of Work: every Ticket by words, state, Source, person and time, a page at a time.
                route("GET", "/api/tickets/find", (query) =>
                    Effect.flatMap(findQuery(query), (asked) =>
                        findTickets(store, rowsOf, asked)
                    )
                ),
                // What the filters of the search offer: the Sources and the people of every Ticket.
                route("GET", "/api/tickets/facets", () =>
                    Effect.map(store.tickets, facetsOf)
                ),
                route("GET", "/api/ticket", (query) => ticketDetail(id(query))),
                route("POST", "/api/ticket/stop", (query, request) =>
                    Effect.gen(function* () {
                        const { reason } = yield* optionalBodyOf(
                            request,
                            Stop,
                            'The body may have "reason": a string.'
                        );

                        const ticket = yield* store.ticket(id(query));

                        if (ticket === undefined || !isOpen(ticket))
                            return outcome(false, "The Ticket is not open.");

                        yield* engine.stop(
                            ticket.id,
                            reason ?? "stopped by the operator"
                        );

                        return { done: true };
                    })
                ),
                route("POST", "/api/ticket/retry", (query) =>
                    Effect.map(engine.retry(id(query)), (done) =>
                        outcome(done, "The Ticket is not blocked or failed.")
                    )
                ),
                route("POST", "/api/ticket/status", (query) =>
                    Effect.map(engine.requestStatus(id(query)), (done) =>
                        outcome(done, "The Ticket's agent does not wait.")
                    )
                ),
                route("POST", "/api/ticket/note", (query, request) =>
                    Effect.gen(function* () {
                        const text = (yield* bodyOf(
                            request,
                            Note,
                            'The body needs "text": a string.'
                        )).text.trim();

                        if (text === "")
                            return outcome(false, "A note needs a text.");

                        return outcome(
                            yield* engine.note(id(query), text),
                            "The Ticket is not open."
                        );
                    })
                ),
                route("POST", "/api/ticket/uncertain/checked", (query) =>
                    Effect.map(
                        engine.checkUncertain(
                            id(query),
                            query.get("call") ?? ""
                        ),
                        (done) =>
                            outcome(
                                done,
                                "The Ticket has no such unchecked call."
                            )
                    )
                )
            );
        })
    );
