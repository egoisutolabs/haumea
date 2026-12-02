// Both Store adapters read activity through time indexes.
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Store } from "../../src/core/ports.ts";

import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { MemoryStore } from "../../src/store/memory.ts";

import { decision, activityTicket } from "../support/plugin/activity.ts";

afterEach(() => vi.restoreAllMocks());

describe("plugin activity", () => {
    it.each([
        ["memory", MemoryStore],
        ["sqlite", sqliteAt(":memory:")],
    ] as const)(
        "reads only current activity on %s, including an updated record",
        async (_name, layer) => {
            await Effect.runPromise(
                Effect.gen(function* () {
                    const store = yield* Store;
                    yield* store.saveDecision(decision("old", 999));
                    yield* store.saveDecision(decision("edge", 1000));
                    expect(
                        (yield* store.decisionsSince({ at: 1000 }, 200)).map(
                            (row) => row.id
                        )
                    ).toEqual(["edge"]);
                    yield* store.saveDecision(decision("old", 1001));
                    expect(
                        (yield* store.decisionsSince({ at: 1001 }, 200)).map(
                            (row) => row.id
                        )
                    ).toEqual(["old"]);

                    const ticket = activityTicket(999);

                    yield* store.saveTicket(ticket);
                    expect(
                        yield* store.ticketsSince({ at: 1000 }, 200)
                    ).toEqual([]);
                    yield* store.saveTicket({
                        ...ticket,
                        reports: [
                            ...ticket.reports,
                            {
                                state: "progress",
                                text: "new",
                                at: new Date(1000).toISOString(),
                            },
                        ],
                    });
                    expect(
                        (yield* store.ticketsSince({ at: 1000 }, 200)).map(
                            (row) => row.id
                        )
                    ).toEqual(["t"]);
                    yield* store.saveTicket({
                        ...ticket,
                        ended: {
                            at: new Date(1001).toISOString(),
                            by: "person",
                            outcome: "stopped",
                        },
                    });
                    expect(
                        (yield* store.ticketsSince({ at: 1001 }, 200)).map(
                            (row) => row.id
                        )
                    ).toEqual(["t"]);
                    yield* store.saveTicket(ticket);
                    expect(
                        yield* store.ticketsSince({ at: 1000 }, 200)
                    ).toEqual([]);
                }).pipe(Effect.provide(layer))
            );
        }
    );
});
