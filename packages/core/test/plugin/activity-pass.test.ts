// Owns the fixed time window and page-at-a-time delivery of each feed pass.
import type { ActivityEntry } from "../../src/admin/activity.ts";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { Store } from "../../src/core/ports.ts";
import { newActivityPoll } from "../../src/plugins/activity.ts";
import * as notify from "../../src/plugins/activity/notify.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { MemoryState } from "../support/plugin/activity.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { activityTicket, decision, watch } from "../support/plugin/activity.ts";

afterEach(() => vi.restoreAllMocks());

for (const [name, layer] of [
    ["memory", MemoryState],
    ["sqlite", sqliteAt(":memory:")],
] as const) {
    it(`excludes future records from Store pages on ${name}`, async () => {
        vi.spyOn(Date, "now").mockReturnValue(1000);
        const plugin = await watch(() => {});
        const returned: number[] = [];
        await Effect.runPromise(
            Effect.gen(function* () {
                const store = yield* Store;

                for (let i = 0; i < 401; i++) {
                    yield* store.saveDecision(decision(`future-${i}`, 1001));
                    yield* store.saveTicket({
                        ...activityTicket(1001),
                        id: `future-${i}`,
                    });
                }

                const track =
                    <A>(
                        read: (
                            ...args: Parameters<typeof store.decisionsSince>
                        ) => Effect.Effect<ReadonlyArray<A>>
                    ) =>
                    (...args: Parameters<typeof store.decisionsSince>) =>
                        read(...args).pipe(
                            Effect.tap((rows) =>
                                Effect.sync(() => returned.push(rows.length))
                            )
                        );

                const poll = yield* newActivityPoll(1000).pipe(
                    Effect.provideService(Store, {
                        ...store,
                        decisionsSince: track(store.decisionsSince),
                        ticketsSince: track(store.ticketsSince),
                    })
                );

                yield* poll;
                yield* poll;
                expect(returned).toEqual([0, 0, 0, 0]);
            }).pipe(
                Effect.scoped,
                Effect.provideService(Plugins, [plugin]),
                Effect.provide(layer)
            )
        );
    });

    it(`delivers each page before reading another on ${name}`, async () => {
        const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
        const seen: string[] = [];
        const plugin = await watch(() => {});
        vi.spyOn(notify, "activityQueues").mockReturnValue(
            Effect.succeed([
                Object.assign(
                    (entry: ActivityEntry) =>
                        Effect.sync(() => {
                            seen.push(entry.id);
                        }),
                    { waiting: Effect.succeed(0) }
                ),
            ])
        );
        await Effect.runPromise(
            Effect.gen(function* () {
                const store = yield* Store;

                for (let i = 0; i < 201; i++) {
                    yield* store.saveDecision(
                        decision(`d-${String(i).padStart(3, "0")}`, 1000)
                    );
                    yield* store.saveTicket({
                        ...activityTicket(1000),
                        id: `t-${String(i).padStart(3, "0")}`,
                    });
                }

                const track =
                    <A>(
                        read: (
                            ...args: Parameters<typeof store.decisionsSince>
                        ) => Effect.Effect<ReadonlyArray<A>>,
                        kind: string
                    ) =>
                    (...args: Parameters<typeof store.decisionsSince>) =>
                        Effect.gen(function* () {
                            if (args[0].id !== undefined)
                                expect(
                                    seen.filter((id) => id.includes(kind))
                                        .length
                                ).toBeGreaterThanOrEqual(200);
                            expect(args[2]).toBe(1000);
                            clock.mockReturnValue(2000);

                            return yield* read(...args);
                        });

                const poll = yield* newActivityPoll(1000).pipe(
                    Effect.provideService(Store, {
                        ...store,
                        decisionsSince: track(
                            store.decisionsSince,
                            ":decision:"
                        ),
                        ticketsSince: track(store.ticketsSince, ":report:"),
                    })
                );

                yield* poll;
                yield* Effect.promise(() =>
                    vi.waitFor(() => expect(seen).toHaveLength(402))
                );
            }).pipe(
                Effect.scoped,
                Effect.provideService(Plugins, [plugin]),
                Effect.provide(layer)
            )
        );
    });
}
