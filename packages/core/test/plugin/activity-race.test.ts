// A commit behind a page cursor is picked up by the next poll's overlap.
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { Store } from "../../src/core/ports.ts";
import { newActivityPoll } from "../../src/plugins/activity.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { MemoryState } from "../support/plugin/activity.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { activityTicket, decision, watch } from "../support/plugin/activity.ts";

afterEach(() => vi.restoreAllMocks());

it.each([
    ["memory", MemoryState],
    ["sqlite", sqliteAt(":memory:")],
] as const)(
    "recovers commits made behind a page cursor on %s",
    async (_name, layer) => {
        const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
        const seen: string[] = [];
        const plugin = await watch((entry) => void seen.push(entry.id));
        await Effect.runPromise(
            Effect.gen(function* () {
                const store = yield* Store;
                yield* store.saveDecision(decision("z", 1000));
                yield* store.saveTicket({ ...activityTicket(1000), id: "z" });
                let insertDecision = true;
                let insertTicket = true;

                const poll = yield* newActivityPoll(1000).pipe(
                    Effect.provideService(Store, {
                        ...store,
                        decisionsSince: (cursor, limit) =>
                            store.decisionsSince(cursor, limit).pipe(
                                Effect.tap(() =>
                                    Effect.gen(function* () {
                                        if (!insertDecision) return;
                                        insertDecision = false;
                                        yield* store.saveDecision(
                                            decision("a", 1000)
                                        );
                                    })
                                )
                            ),
                        ticketsSince: (cursor, limit) =>
                            store.ticketsSince(cursor, limit).pipe(
                                Effect.tap(() =>
                                    Effect.gen(function* () {
                                        if (!insertTicket) return;
                                        insertTicket = false;
                                        yield* store.saveTicket({
                                            ...activityTicket(1000),
                                            id: "a",
                                        });
                                    })
                                )
                            ),
                    })
                );

                yield* poll;
                yield* Effect.promise(() =>
                    vi.waitFor(() => expect(seen).toHaveLength(2))
                );
                clock.mockReturnValue(4000);
                yield* poll;
                yield* Effect.promise(() =>
                    vi.waitFor(() => expect(seen).toHaveLength(4))
                );
                yield* poll;
                yield* Effect.sleep("20 millis");
                expect(new Set(seen).size).toBe(4);
                expect(seen).toHaveLength(4);
            }).pipe(
                Effect.scoped,
                Effect.provideService(Plugins, [plugin]),
                Effect.provide(layer)
            )
        );
    }
);
