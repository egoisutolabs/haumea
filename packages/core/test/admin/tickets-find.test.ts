// Tests of the search of Work: ended work older than the newest thousand is found, a page at a time, by words,
// state, Source, person and time; and a query that does not decode is told so. They run on the memory Store and,
// under `HAUMEA_TEST_STORE=sqlite`, on SQLite.
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Ticket } from "../../src/core/models/ticket.ts";
import { ticket, ticketsServed } from "./support.ts";

const at = (minute: number): string =>
    new Date(
        Date.parse("2026-11-01T00:00:00.000Z") + minute * 60_000
    ).toISOString();

const ended = (id: string, minute: number, change: Partial<Ticket> = {}) =>
    ticket(id, {
        assignments: [{ id: `a-${id}`, state: "ended", createdAt: at(minute) }],
        ended: { by: "executor", outcome: "completed", at: at(minute + 1) },
        ...change,
    });

const ids = (body: { rows: ReadonlyArray<{ id: string }> }) =>
    body.rows.map((row) => row.id);

describe("the search of Work", () => {
    it.effect(
        "finds an ended piece of work that is older than the newest 1000, by a word of its Report",
        () =>
            Effect.gen(function* () {
                const { call, store } = yield* ticketsServed;

                yield* store.saveTicket(
                    ended("k-old", 0, {
                        reports: [
                            {
                                state: "ready",
                                text: "The certificate of payments was renewed.",
                                at: at(1),
                            },
                        ],
                    })
                );

                for (let index = 1; index <= 1005; index += 1)
                    yield* store.saveTicket(ended(`k-${index}`, index * 2));

                // The list of the newest ended Tickets cannot hold it, however much it asks for.
                const newest = yield* call(
                    "/api/tickets?state=ended&limit=5000"
                );

                expect(newest.body).toHaveLength(1000);
                expect(
                    newest.body.some(
                        (row: { id: string }) => row.id === "k-old"
                    )
                ).toBe(false);

                const found = yield* call(
                    "/api/tickets/find?q=Certificate+payments"
                );

                expect(found.status).toBe(200);
                expect(ids(found.body)).toEqual(["k-old"]);
                expect(found.body.counts).toMatchObject({ all: 1, ended: 1 });
                expect(found.body.next).toBeUndefined();
            }),
        20_000
    );

    it.effect(
        "pages through everything in one order: who must act first, then the newest change, with no row twice",
        () =>
            Effect.gen(function* () {
                const { call, store } = yield* ticketsServed;

                for (let index = 1; index <= 7; index += 1)
                    yield* store.saveTicket(ended(`k-e${index}`, index * 10));

                yield* store.saveTicket(
                    ticket("k-open", {
                        assignments: [
                            {
                                id: "a-open",
                                state: "running",
                                createdAt: at(5),
                            },
                        ],
                    })
                );

                const seen: string[] = [];
                let path = "/api/tickets/find?limit=3";

                for (let page = 0; page < 5; page += 1) {
                    const { body } = yield* call(path);

                    seen.push(...ids(body));

                    if (body.next === undefined) break;

                    path = `/api/tickets/find?limit=3&cursor=${body.next}`;
                }

                // The open work is first though it changed long ago; the ended work follows, newest first.
                expect(seen).toEqual([
                    "k-open",
                    "k-e7",
                    "k-e6",
                    "k-e5",
                    "k-e4",
                    "k-e3",
                    "k-e2",
                    "k-e1",
                ]);

                const onlyEnded = yield* call(
                    "/api/tickets/find?state=ended&limit=2"
                );

                expect(ids(onlyEnded.body)).toEqual(["k-e7", "k-e6"]);
                expect(onlyEnded.body.next).toBeTypeOf("string");
                // The counts are of the whole search, not of the page or of the chosen state.
                expect(onlyEnded.body.counts).toEqual({
                    all: 8,
                    person: 0,
                    worker: 1,
                    event: 0,
                    ended: 7,
                    failed: 0,
                });
            })
    );

    it.effect(
        "narrows by Source, by who asked and by the time of the last change, and says what the filters offer",
        () =>
            Effect.gen(function* () {
                const { call, store } = yield* ticketsServed;

                yield* store.saveTicket(ended("k-a", 10));
                yield* store.saveTicket(ended("k-b", 100));
                yield* store.saveTicket(
                    ended("k-ci", 200, {
                        mandate: {
                            ...ticket("k-ci").mandate,
                            strength: "inferred",
                            actor: {
                                source: "ci",
                                id: "jenkins",
                                human: false,
                                name: "Jenkins",
                            },
                            basis: { via: "bot", source: "ci", row: "events" },
                        },
                    })
                );

                const of = (query: string) =>
                    Effect.map(call(`/api/tickets/find?${query}`), ({ body }) =>
                        ids(body)
                    );

                expect(yield* of("source=ci")).toEqual(["k-ci"]);
                expect(yield* of("person=operator")).toEqual(["k-b", "k-a"]);
                expect(
                    yield* of(`since=${encodeURIComponent(at(50))}`)
                ).toEqual(["k-ci", "k-b"]);
                expect(
                    yield* of(
                        `since=${Date.parse(at(50))}&until=${Date.parse(at(150))}`
                    )
                ).toEqual(["k-b"]);
                expect(yield* of("q=jenkins")).toEqual(["k-ci"]);
                // Only ended work has an outcome: the one that failed is found by it.
                yield* store.saveTicket(
                    ended("k-failed", 300, {
                        ended: {
                            by: "executor",
                            outcome: "failed",
                            at: at(301),
                        },
                    })
                );
                expect(yield* of("outcome=failed")).toEqual(["k-failed"]);
                expect(yield* of("outcome=failed&source=ci")).toEqual([]);
                expect(yield* of("q=nothing-has-this")).toEqual([]);

                yield* store.saveTicket(ended("k-failed", 300));
                expect((yield* call("/api/tickets/facets")).body).toEqual({
                    sources: ["ci", "console"],
                    people: [
                        { id: "operator", name: "Ada" },
                        { id: "jenkins", name: "Jenkins" },
                    ],
                });
            })
    );

    it.effect(
        "answers 400 with the field named for a query that does not decode",
        () =>
            Effect.gen(function* () {
                const { call } = yield* ticketsServed;

                expect(yield* call("/api/tickets/find?state=done")).toEqual({
                    status: 400,
                    body: {
                        error: "The query's state must be one of: all, person, worker, event, ended, failed.",
                    },
                });
                expect(yield* call("/api/tickets/find?limit=0")).toEqual({
                    status: 400,
                    body: {
                        error: "The query's limit must be a whole number from 1 to 200.",
                    },
                });
                expect(
                    yield* call("/api/tickets/find?since=yesterday")
                ).toEqual({
                    status: 400,
                    body: {
                        error: "The query's since must be a time: epoch milliseconds, or an ISO time such as 2026-12-01T10:00:00Z.",
                    },
                });
                expect(
                    (yield* call("/api/tickets/find?cursor=not-a-cursor"))
                        .status
                ).toBe(400);
            })
    );
});
