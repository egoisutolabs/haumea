// One effect again, now: the queue's own rule for a person's Retry. A parked effect, and one that failed and waits
// for its next try, become due at once with their failed tries still counted; one that only waits for its turn,
// and one that is gone, are left alone. On the memory queue and on SQLite.
import { expect, it } from "@effect/vitest";
import { Effect, type Layer } from "effect";
import { EffectQueue, MemoryEffects, PARKED } from "../src/core/effects.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";

const QUEUES: ReadonlyArray<
    readonly [string, () => Layer.Layer<EffectQueue, unknown>]
> = [
    ["memory", () => MemoryEffects],
    ["sqlite", () => sqliteAt(":memory:")],
];

for (const [name, layer] of QUEUES)
    it.effect(
        `makes one parked or failing effect due now and keeps its failed tries, on ${name}`,
        () =>
            Effect.gen(function* () {
                const queue = yield* EffectQueue;

                for (const key of ["parked", "failing", "waiting", "other"])
                    yield* queue.enqueue("reply", key, "");

                const row = (key: string) =>
                    Effect.map(queue.listed, (all) =>
                        all.find((each) => each.key === key)
                    );

                const parked = yield* row("parked");
                const failing = yield* row("failing");
                const other = yield* row("other");

                if (
                    parked === undefined ||
                    failing === undefined ||
                    other === undefined
                )
                    throw new Error("rows missing");

                yield* queue.reschedule(parked, PARKED, "refused");
                yield* queue.reschedule(failing, 9_999_999, "down");
                yield* queue.reschedule(other, PARKED, "refused");

                expect(yield* queue.retryNow("reply", "parked")).toBe(true);
                expect(yield* queue.retryNow("reply", "failing")).toBe(true);
                // It did not fail: it runs by itself. And one that is not there.
                expect(yield* queue.retryNow("reply", "waiting")).toBe(false);
                expect(yield* queue.retryNow("reply", "gone")).toBe(false);
                expect(yield* queue.retryNow("notice", "parked")).toBe(false);

                expect(yield* row("parked")).toMatchObject({
                    due: 0,
                    attempts: 1,
                    error: "refused",
                });
                expect(yield* row("failing")).toMatchObject({
                    due: 0,
                    attempts: 1,
                    error: "down",
                });
                // Only the one that was asked for: another parked effect stays parked.
                expect(yield* queue.parked("reply")).toEqual(["other"]);
            }).pipe(Effect.provide(layer()))
    );
