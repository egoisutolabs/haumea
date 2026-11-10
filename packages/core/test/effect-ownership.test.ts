// Safety regressions of who owns an effect while it runs, including the repaired SQLite ABA counterexample.
import { expect, it } from "vitest";
import { Effect } from "effect";
import { EffectQueue, MemoryEffects } from "../src/core/effects.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";

for (const [adapter, layer] of Object.entries({
    memory: MemoryEffects,
    sqlite: sqliteAt(":memory:"),
})) {
    for (const removal of ["cancel", "complete"] as const) {
        for (const operation of ["complete", "retry", "defer"] as const) {
            it(`${adapter}: stale ${operation} after ${removal}/reinsert preserves replacement`, async () => {
                const state = await Effect.runPromise(
                    Effect.gen(function* () {
                        const queue = yield* EffectQueue;

                        yield* queue.enqueue("work", "same-key", "old");
                        const old = (yield* queue.rows("work", 1))[0];

                        if (old === undefined)
                            throw new Error("Missing old row");

                        if (removal === "cancel")
                            yield* queue.cancel("work", "same-key");
                        else yield* queue.complete(old);

                        yield* queue.enqueue("work", "same-key", "replacement");
                        const before = (yield* queue.rows("work", 1))[0];

                        if (before === undefined)
                            throw new Error("Missing replacement row");

                        if (operation === "complete")
                            yield* queue.complete(old);
                        else
                            yield* queue.reschedule(
                                old,
                                0,
                                operation === "retry"
                                    ? "stale failure"
                                    : undefined
                            );

                        return {
                            old,
                            before,
                            after: (yield* queue.rows("work", 1))[0],
                        };
                    }).pipe(Effect.provide(layer))
                );

                expect(state.before.payload).toBe("replacement");
                expect(state.before.generation).toBe(state.old.generation);
                expect(state.before.seq).toBeGreaterThan(state.old.seq);
                expect(state.after).toEqual(state.before);
            });
        }
    }
}
