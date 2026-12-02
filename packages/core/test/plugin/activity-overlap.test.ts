// Late commits inside the overlap arrive once; a new judgment has its own entry id.
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import type { ActivityEntry } from "../../src/plugin.ts";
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
    "gives late commits and retained entries once on %s",
    async (_name, layer) => {
        const clock = vi.spyOn(Date, "now").mockReturnValue(11000);
        const seen: ActivityEntry[] = [];
        const plugin = await watch((entry) => void seen.push(entry));
        await Effect.runPromise(
            Effect.gen(function* () {
                const store = yield* Store;
                const poll = yield* newActivityPoll(1000);
                yield* store.saveDecision(decision("a", 1000));
                yield* store.saveTicket(activityTicket(1000));
                yield* poll;
                yield* Effect.promise(() =>
                    vi.waitFor(() => expect(seen).toHaveLength(2))
                );
                // Exactly ten seconds behind the last pass, before its earlier page cursor.
                yield* store.saveDecision(decision("0-late", 1000));
                yield* store.saveTicket({
                    ...activityTicket(1000),
                    id: "late",
                });
                yield* poll;
                yield* Effect.sleep("20 millis");
                expect(seen).toHaveLength(4);
                expect(new Set(seen.map((entry) => entry.id)).size).toBe(4);
                clock.mockReturnValue(12000);
                yield* poll;
                yield* store.saveDecision(decision("too-late", 1000));
                yield* poll;
                yield* Effect.sleep("20 millis");
                expect(seen).toHaveLength(4);
            }).pipe(
                Effect.scoped,
                Effect.provideService(Plugins, [plugin]),
                Effect.provide(layer)
            )
        );
    }
);

it.each([
    ["memory", MemoryState],
    ["sqlite", sqliteAt(":memory:")],
] as const)(
    "gives a fresh entry id to a new judgment on %s",
    async (_name, layer) => {
        const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
        const seen: ActivityEntry[] = [];
        const plugin = await watch((entry) => void seen.push(entry));
        await Effect.runPromise(
            Effect.gen(function* () {
                const store = yield* Store;
                const poll = yield* newActivityPoll(1000);
                yield* store.saveDecision(decision("a", 1000));
                yield* poll;
                clock.mockReturnValue(1001);
                yield* poll;
                yield* store.saveDecision(decision("a", 1001));
                yield* poll;
                yield* poll;
                yield* Effect.sleep("20 millis");
                expect(seen.map((entry) => entry.at)).toEqual([1000, 1001]);
                expect(new Set(seen.map((entry) => entry.id)).size).toBe(2);
            }).pipe(
                Effect.scoped,
                Effect.provideService(Plugins, [plugin]),
                Effect.provide(layer)
            )
        );
    }
);
