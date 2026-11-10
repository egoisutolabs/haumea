// Tests of the durable effect queue on memory and on SQLite.
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Duration, Effect, Fiber, Layer, Ref } from "effect";
import { TestClock } from "effect/testing";
import {
    EffectFailed,
    EffectQueue,
    Later,
    MemoryEffects,
    Rejected,
    runEffects,
    type EffectHandler,
} from "../src/core/effects.ts";
import { effectHealth } from "../src/core/effect-health.ts";
import { Store } from "../src/core/ports.ts";
import { MemoryStore } from "../src/store/memory.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";

const adapters = {
    memory: Layer.mergeAll(MemoryEffects, MemoryStore),
    sqlite: sqliteAt(":memory:"),
};

/** Let the dispatcher and its attempts run, as the clock moves on. */
const settle = (duration: Duration.Input = "0 millis") =>
    TestClock.adjust(duration).pipe(
        Effect.andThen(Effect.yieldNow),
        Effect.andThen(Effect.yieldNow)
    );

for (const [name, layer] of Object.entries(adapters)) {
    describe(`effects on ${name}`, () => {
        const harness = (handler: EffectHandler) =>
            Effect.gen(function* () {
                const context = yield* Layer.build(layer);

                const queue = yield* EffectQueue.pipe(
                    Effect.provideContext(context)
                );

                const store = yield* Store.pipe(Effect.provideContext(context));

                yield* runEffects(new Map([["work", handler]])).pipe(
                    Effect.provideContext(context),
                    Effect.forkScoped
                );

                return { queue, store };
            });

        it.effect(
            "runs a due effect that is stored behind many effects waiting for a retry, and says so on the health view",
            () =>
                Effect.gen(function* () {
                    const runs = yield* Ref.make<ReadonlyArray<string>>([]);

                    const { queue } = yield* harness({
                        run: (payload) =>
                            payload === "bad"
                                ? Effect.fail(
                                      new EffectFailed({
                                          message: "far side down",
                                      })
                                  )
                                : Ref.update(runs, (all) => [...all, payload]),
                        limit: 32,
                        retry: ["1 hour", "1 hour"],
                    });

                    // More failing effects than one page of the dispatcher, each now waiting an hour.
                    for (let index = 0; index < 20; index++)
                        yield* queue.enqueue("work", `bad-${index}`, "bad");

                    yield* settle("10 millis");
                    yield* settle("2 seconds");
                    yield* queue.enqueue("work", "good", "good");
                    yield* settle("10 millis");
                    yield* settle("2 seconds");

                    expect(yield* Ref.get(runs)).toEqual(["good"]);

                    // One failure is not yet an error; three in a row are.
                    const listed = yield* queue.listed;

                    expect(effectHealth(listed)).toEqual({
                        state: "ok",
                        detail: "no effect keeps failing",
                    });

                    const failing = effectHealth(
                        listed.map((row) =>
                            row.key === "bad-3" ? { ...row, attempts: 3 } : row
                        )
                    );

                    expect(failing.state).toBe("degraded");
                    expect(failing.detail).toBe(
                        "1 failing (work); work bad-3 failed 3 times, the last failure: far side down"
                    );
                })
        );

        it.effect("runs an effect one time, then removes it", () =>
            Effect.gen(function* () {
                const runs = yield* Ref.make<ReadonlyArray<string>>([]);

                const { queue } = yield* harness({
                    run: (payload) =>
                        Ref.update(runs, (all) => [...all, payload]),
                });

                yield* queue.enqueue("work", "a", "one");
                yield* settle("10 millis");
                yield* settle("5 seconds");

                expect(yield* Ref.get(runs)).toEqual(["one"]);
                expect(yield* queue.pending("work")).toBe(false);
            })
        );

        it.effect(
            "runs a failed effect again with backoff, and counts its attempts",
            () =>
                Effect.gen(function* () {
                    const seen = yield* Ref.make<ReadonlyArray<number>>([]);

                    const { queue } = yield* harness({
                        run: (_payload, _key, attempts) =>
                            Ref.update(seen, (all) => [...all, attempts]).pipe(
                                Effect.andThen(
                                    attempts < 2
                                        ? Effect.fail(
                                              new EffectFailed({
                                                  message: "down",
                                              })
                                          )
                                        : Effect.void
                                )
                            ),
                        retry: ["2 seconds", "1 minute"],
                    });

                    yield* queue.enqueue("work", "a", "x");
                    yield* settle("10 millis");
                    expect(yield* Ref.get(seen)).toEqual([0]);

                    yield* settle("1 second");
                    expect(yield* Ref.get(seen)).toEqual([0]);

                    yield* settle("2 seconds");
                    expect(yield* Ref.get(seen)).toEqual([0, 1]);

                    yield* settle("5 seconds");
                    expect(yield* Ref.get(seen)).toEqual([0, 1, 2]);
                    expect(yield* queue.pending("work")).toBe(false);
                })
        );

        it.effect(
            "parks a refused payload until it is unparked, and runs it then",
            () =>
                Effect.gen(function* () {
                    const runs = yield* Ref.make(0);
                    const refuse = yield* Ref.make(true);

                    const { queue } = yield* harness({
                        run: () =>
                            Effect.gen(function* () {
                                yield* Ref.update(runs, (n) => n + 1);

                                if (yield* Ref.get(refuse))
                                    return yield* new Rejected({
                                        message: "bad arguments",
                                    });
                            }),
                    });

                    yield* queue.enqueue("work", "a", "x");
                    yield* settle("10 millis");
                    yield* settle("10 minutes");

                    // Parked: no timer runs it again.
                    expect(yield* Ref.get(runs)).toBe(1);
                    expect(yield* queue.parked("work")).toEqual(["a"]);

                    yield* Ref.set(refuse, false);
                    yield* queue.unpark();
                    yield* settle("10 millis");

                    expect(yield* Ref.get(runs)).toBe(2);
                    expect(yield* queue.pending("work")).toBe(false);
                })
        );

        it.effect(
            "parks an effect after its last attempt, so an ordered kind goes on with the next one",
            () =>
                Effect.gen(function* () {
                    const runs = yield* Ref.make<ReadonlyArray<string>>([]);

                    const { queue } = yield* harness({
                        run: (payload) =>
                            Ref.update(runs, (all) => [...all, payload]).pipe(
                                Effect.andThen(
                                    payload === "bad"
                                        ? Effect.fail(
                                              new EffectFailed({
                                                  message: "always fails",
                                              })
                                          )
                                        : Effect.void
                                )
                            ),
                        ordered: true,
                        maxAttempts: 3,
                        retry: ["1 second", "1 second"],
                    });

                    yield* queue.enqueue("work", "first", "bad");
                    yield* queue.enqueue("work", "second", "good");

                    for (let turn = 0; turn < 6; turn++)
                        yield* settle("2 seconds");

                    // Three attempts, then it waits for a person; the one behind it ran.
                    expect(yield* Ref.get(runs)).toEqual([
                        "bad",
                        "bad",
                        "bad",
                        "good",
                    ]);
                    expect(yield* queue.parked("work")).toEqual(["first"]);
                    expect(
                        (yield* queue.listed).map((row) => row.error)
                    ).toEqual(["always fails"]);
                })
        );

        it.effect("waits after Later without counting a failure", () =>
            Effect.gen(function* () {
                const seen = yield* Ref.make<ReadonlyArray<number>>([]);
                const off = yield* Ref.make(true);

                const { queue } = yield* harness({
                    run: (_payload, _key, attempts) =>
                        Effect.gen(function* () {
                            yield* Ref.update(seen, (all) => [
                                ...all,
                                attempts,
                            ]);

                            if (yield* Ref.get(off))
                                return yield* new Later({
                                    reason: "Source off",
                                });
                        }),
                });

                yield* queue.enqueue("work", "a", "x");
                yield* settle("10 millis");
                yield* settle("3 seconds");
                yield* Ref.set(off, false);
                yield* settle("3 seconds");

                expect(yield* Ref.get(seen)).toEqual([0, 0, 0]);
                expect(yield* queue.pending("work")).toBe(false);
            })
        );

        it.effect(
            "keeps a payload that changed while its attempt ran, and runs it",
            () =>
                Effect.gen(function* () {
                    const runs = yield* Ref.make<ReadonlyArray<string>>([]);
                    const entered = yield* Deferred.make<void>();
                    const release = yield* Deferred.make<void>();

                    const { queue } = yield* harness({
                        run: (payload) =>
                            Effect.gen(function* () {
                                yield* Ref.update(runs, (all) => [
                                    ...all,
                                    payload,
                                ]);

                                if (payload === "old") {
                                    yield* Deferred.succeed(entered, undefined);
                                    yield* Deferred.await(release);
                                }
                            }),
                    });

                    yield* queue.enqueue("work", "a", "old");
                    yield* settle("10 millis");
                    yield* Deferred.await(entered);
                    yield* queue.enqueue("work", "a", "new");
                    yield* Deferred.succeed(release, undefined);
                    yield* settle("10 millis");
                    yield* settle("2 seconds");

                    expect(yield* Ref.get(runs)).toEqual(["old", "new"]);
                    expect(yield* queue.pending("work")).toBe(false);
                })
        );

        it.effect(
            "holds back later effects of an ordered kind behind a failed one",
            () =>
                Effect.gen(function* () {
                    const runs = yield* Ref.make<ReadonlyArray<string>>([]);
                    const down = yield* Ref.make(true);

                    const { queue } = yield* harness({
                        run: (payload) =>
                            Effect.gen(function* () {
                                if (
                                    payload === "first" &&
                                    (yield* Ref.get(down))
                                )
                                    return yield* new EffectFailed({
                                        message: "down",
                                    });

                                yield* Ref.update(runs, (all) => [
                                    ...all,
                                    payload,
                                ]);
                            }),
                        ordered: true,
                    });

                    yield* queue.enqueue("work", "a", "first");
                    yield* queue.enqueue("work", "b", "second");
                    yield* settle("10 millis");
                    yield* settle("1 second");
                    expect(yield* Ref.get(runs)).toEqual([]);

                    yield* Ref.set(down, false);
                    yield* settle("3 seconds");
                    yield* settle("1 second");
                    expect(yield* Ref.get(runs)).toEqual(["first", "second"]);
                })
        );

        it.effect(
            "runs an effect that a stopped process left, after the restart",
            () =>
                Effect.gen(function* () {
                    const runs = yield* Ref.make<ReadonlyArray<string>>([]);
                    const context = yield* Layer.build(layer);

                    const queue = yield* EffectQueue.pipe(
                        Effect.provideContext(context)
                    );

                    yield* queue.enqueue("work", "a", "left");

                    const restarted = yield* runEffects(
                        new Map([
                            [
                                "work",
                                {
                                    run: (payload: string) =>
                                        Ref.update(runs, (all) => [
                                            ...all,
                                            payload,
                                        ]),
                                },
                            ],
                        ])
                    ).pipe(Effect.provideContext(context), Effect.forkScoped);

                    yield* settle("10 millis");
                    yield* settle("2 seconds");
                    yield* Fiber.interrupt(restarted);

                    expect(yield* Ref.get(runs)).toEqual(["left"]);
                })
        );
    });
}

describe("effects in a transaction on SQLite", () => {
    it.effect("an effect commits and rolls back with its decision", () =>
        Effect.gen(function* () {
            const context = yield* Layer.build(sqliteAt(":memory:"));

            const queue = yield* EffectQueue.pipe(
                Effect.provideContext(context)
            );

            const store = yield* Store.pipe(Effect.provideContext(context));

            yield* store
                .transact(
                    queue
                        .enqueue("work", "lost", "x")
                        .pipe(Effect.andThen(Effect.die("crash before commit")))
                )
                .pipe(Effect.exit);
            yield* store.transact(queue.enqueue("work", "kept", "y"));

            expect(
                (yield* queue.rows("work", 10)).map((row) => row.key)
            ).toEqual(["kept"]);
        })
    );
});
