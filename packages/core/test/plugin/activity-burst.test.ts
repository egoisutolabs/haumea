// A feed drains every bounded Store page, including a burst of equal-time records.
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
    "drains bounded Decision and Ticket pages on %s",
    async (_name, layer) => {
        vi.spyOn(Date, "now").mockReturnValue(1000);
        const seen: string[] = [];
        const plugin = await watch((entry) => void seen.push(entry.id));
        await Effect.runPromise(
            Effect.gen(function* () {
                const store = yield* Store;

                for (let i = 0; i < 401; i++) {
                    const id = String(i).padStart(3, "0");
                    yield* store.saveDecision(decision(id, 1000));
                    yield* store.saveTicket({ ...activityTicket(1000), id });
                }

                const sizes: number[] = [];

                const decisionsSince = vi.fn(
                    (...args: Parameters<typeof store.decisionsSince>) =>
                        store
                            .decisionsSince(...args)
                            .pipe(
                                Effect.tap((rows) =>
                                    Effect.sync(() => sizes.push(rows.length))
                                )
                            )
                );

                const ticketsSince = vi.fn(
                    (...args: Parameters<typeof store.ticketsSince>) =>
                        store
                            .ticketsSince(...args)
                            .pipe(
                                Effect.tap((rows) =>
                                    Effect.sync(() => sizes.push(rows.length))
                                )
                            )
                );

                const poll = yield* newActivityPoll(1000).pipe(
                    Effect.provideService(Store, {
                        ...store,
                        decisionsSince,
                        ticketsSince,
                    })
                );

                yield* poll;
                expect(sizes).toEqual([200, 200, 1, 0, 200, 200, 1, 0]);
                expect(
                    decisionsSince.mock.calls.every((args) => args[1] === 200)
                ).toBe(true);
                expect(
                    ticketsSince.mock.calls.every((args) => args[1] === 200)
                ).toBe(true);
                yield* Effect.promise(() =>
                    vi.waitFor(() => expect(seen).toHaveLength(802))
                );
                yield* poll;
                yield* Effect.sleep("20 millis");
                expect(seen).toHaveLength(802);
                expect(new Set(seen).size).toBe(802);
            }).pipe(
                Effect.scoped,
                Effect.provideService(Plugins, [plugin]),
                Effect.provide(layer)
            )
        );
    }
);
