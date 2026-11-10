// The routes of the operator's dashboard: what haumea does now, the history of one piece of work, and a person's
// actions (`EngineForPeople`). Every route passes the guard first. The reads change nothing.
import { Effect, Layer, Schema } from "effect";
import type { HttpServerRequest } from "effect/http";
import { EffectQueue } from "../core/effects.ts";
import { Engine, type EngineForPeople } from "../core/engine.ts";
import { isOpen } from "../core/models/ticket.ts";
import { Receipts } from "../core/outbox.ts";
import { Store } from "../core/ports.ts";
import { adminReads } from "./api-reads.ts";
import { outcome, routesOn } from "./route.ts";

/** How many ended Tickets one answer holds. */
const ENDED_SHOWN = 100;

const Body = Schema.Struct({
    reason: Schema.optionalKey(Schema.String),
    text: Schema.optionalKey(Schema.String),
});

/** The routes, for a dashboard that listens on `port`. */
export const adminRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const store = yield* Store;
            const effects = yield* EffectQueue;
            const receipts = yield* Receipts;
            const engine: EngineForPeople = yield* Engine;
            const reads = yield* adminReads;

            const route = routesOn(port);

            const body = (request: HttpServerRequest.HttpServerRequest) =>
                request.json.pipe(
                    Effect.flatMap(Schema.decodeUnknownEffect(Body)),
                    Effect.orElseSucceed((): typeof Body.Type => ({}))
                );

            const id = (query: URLSearchParams) => query.get("id") ?? "";

            return Layer.mergeAll(
                route("GET", "/api/overview", () => reads.overview),
                route("GET", "/api/tickets", (query) =>
                    reads.rowsOf(
                        (query.get("state") ?? "open") === "ended"
                            ? store.recentEnded(ENDED_SHOWN)
                            : store.openTickets
                    )
                ),
                route("GET", "/api/ticket", (query) =>
                    reads.ticketDetail(id(query))
                ),
                route("GET", "/api/thread", (query) =>
                    reads.thread(query.get("key") ?? "")
                ),
                route("GET", "/api/effects", () => effects.listed),
                route("GET", "/api/messages", () => receipts.stuck),
                route("POST", "/api/ticket/stop", (query, request) =>
                    Effect.gen(function* () {
                        const ticket = yield* store.ticket(id(query));

                        if (ticket === undefined || !isOpen(ticket))
                            return {
                                done: false,
                                why: "The Ticket is not open.",
                            };

                        yield* engine.stop(
                            ticket.id,
                            (yield* body(request)).reason ??
                                "stopped by the operator"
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
                        const text = ((yield* body(request)).text ?? "").trim();

                        if (text === "")
                            return { done: false, why: "A note needs a text." };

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
                ),
                route("POST", "/api/trigger/reevaluate", (query) =>
                    Effect.map(engine.reevaluate(id(query)), (done) =>
                        outcome(done, "No such Trigger.")
                    )
                ),
                route("POST", "/api/decision/dismiss", (query) =>
                    Effect.map(engine.dismiss(id(query)), (done) =>
                        outcome(
                            done,
                            "Only an unavailable Decision can be dismissed."
                        )
                    )
                ),
                route("POST", "/api/effects/unpark", () =>
                    Effect.as(effects.unpark(), { done: true })
                )
            );
        })
    );
