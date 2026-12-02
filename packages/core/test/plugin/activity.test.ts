// Polling reads recent activity and skips old notices.
import { Effect, Layer } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActivityEntry } from "../../src/plugin.ts";
import { Store } from "../../src/core/ports.ts";
import { newActivityPoll, PluginActivity } from "../../src/plugins/activity.ts";

import { Plugins } from "../../src/plugins/load.ts";

import { MemoryState } from "../support/plugin/activity.ts";

import {
    decision,
    at,
    watch,
    activityTicket,
} from "../support/plugin/activity.ts";

afterEach(() => vi.restoreAllMocks());

describe("plugin activity", () => {
    it("gives all three entry kinds once, skips history and does not cap bursts at the dashboard limit", async () => {
        const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
        const notices: ActivityEntry[] = [];
        const plugin = await watch((event) => void notices.push(event));
        await Effect.runPromise(
            Effect.gen(function* () {
                const store = yield* Store;
                yield* store.saveDecision(decision("old", 999));
                const poll = yield* newActivityPoll(1000);

                for (let i = 0; i < 70; i++)
                    yield* store.saveDecision(decision(`d${i}`, 1000));
                yield* store.saveTicket({
                    ...activityTicket(1000),
                    ended: { by: "executor", outcome: "completed", at },
                });
                yield* poll;
                yield* poll;
                yield* Effect.promise(() =>
                    vi.waitFor(() => expect(notices).toHaveLength(72))
                );
                expect(notices.slice(-2).map((notice) => notice.kind)).toEqual([
                    "ended",
                    "report",
                ]);
                // A new process starts later: it neither replays a notice nor catches up on downtime.
                yield* store.saveDecision(decision("downtime", 1003));
                clock.mockReturnValue(1004);
                const restarted = yield* newActivityPoll(1004);
                yield* restarted;
                yield* Effect.promise(() =>
                    vi.waitFor(() => expect(notices).toHaveLength(72))
                );
                yield* store.saveDecision(decision("new", 1004));
                yield* restarted;
                yield* Effect.promise(() =>
                    vi.waitFor(() =>
                        expect(notices.at(-1)?.id).toBe("new:decision:1004")
                    )
                );
                clock.mockReturnValue(1005);
                yield* restarted;
                yield* store.saveDecision(decision("new", 1006));
                yield* restarted;
                yield* Effect.sleep("20 millis");
                expect(notices).toHaveLength(73);
                clock.mockReturnValue(1006);
                yield* restarted;
                yield* Effect.promise(() =>
                    vi.waitFor(() => expect(notices).toHaveLength(74))
                );
                expect(notices.at(-1)?.at).toBe(1006);
            }).pipe(
                Effect.scoped,
                Effect.provideService(Plugins, [plugin]),
                Effect.provide(MemoryState)
            )
        );
        clock.mockRestore();
    });

    it("does not read historical records on an idle pass", async () => {
        const plugin = await watch(() => {});
        await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const store = yield* Store;
                    const read = vi.fn(store.recentDecisions);
                    yield* store.saveDecision(decision("history", 1));

                    const poll = yield* newActivityPoll(Date.now()).pipe(
                        Effect.provideService(Store, {
                            ...store,
                            recentDecisions: read,
                            tickets: Effect.die("full Ticket scan"),
                        })
                    );

                    yield* poll;
                    yield* poll;
                    expect(read).not.toHaveBeenCalled();
                })
            ).pipe(
                Effect.provideService(Plugins, [plugin]),
                Effect.provide(MemoryState)
            )
        );
    });

    it("does not read the Store without an activity hook", async () => {
        const read = vi.fn(() => Effect.die("unexpected Store read"));
        await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const store = yield* Store;
                    yield* Layer.build(PluginActivity).pipe(
                        Effect.provideService(Store, {
                            ...store,
                            recentDecisions: read,
                        })
                    );
                })
            ).pipe(Effect.provide(MemoryState))
        );
        expect(read).not.toHaveBeenCalled();
    });
});
