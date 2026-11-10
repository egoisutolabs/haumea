// Tests of the runtime wiring: the timer pass keeps a timer that no handler takes, and handler sets join without
// overlap.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Ref } from "effect";
import { combine, handlers } from "../src/core/handlers.ts";
import {
    fireDue,
    MemoryTimers,
    Timers,
    type FailingTimers,
} from "../src/core/timers.ts";

const timer = (id: string, kind: string, at: number) => ({
    id,
    kind,
    at,
    payload: id,
});

describe("timer pass", () => {
    it.effect(
        "fires the due timers of known kinds, and keeps a timer whose kind has no handler",
        () =>
            Effect.gen(function* () {
                const timers = yield* Timers;
                const fired = yield* Ref.make<ReadonlyArray<string>>([]);

                yield* timers.schedule(timer("a", "known", 10));
                yield* timers.schedule(timer("b", "unknown", 10));
                yield* timers.schedule(timer("c", "known", 50));

                const record = new Map([
                    [
                        "known",
                        (due: { readonly id: string }) =>
                            Ref.update(fired, (all) => [...all, due.id]),
                    ],
                ]);

                expect(yield* fireDue(record, 20)).toEqual(["unknown"]);
                expect(yield* Ref.get(fired)).toEqual(["a"]);
                expect((yield* timers.due(100)).map((due) => due.id)).toEqual([
                    "b",
                    "c",
                ]);

                // Once a handler exists, the kept timer fires.
                const later = new Map([
                    ...record,
                    [
                        "unknown",
                        (due: { readonly id: string }) =>
                            Ref.update(fired, (all) => [...all, due.id]),
                    ],
                ]);

                expect(yield* fireDue(later, 100)).toEqual([]);
                expect(yield* Ref.get(fired)).toEqual(["a", "b", "c"]);
                expect(yield* timers.due(100)).toEqual([]);
            }).pipe(Effect.provide(MemoryTimers))
    );

    it.effect(
        "keeps a timer whose handler failed, and fires it again after a wait that grows",
        () =>
            Effect.gen(function* () {
                const timers = yield* Timers;
                const calls = yield* Ref.make(0);
                const failing: FailingTimers = new Map();

                yield* timers.schedule(timer("a", "flaky", 10));

                // The handler fails two times, as a storage error would, and then works.
                const flaky = new Map([
                    [
                        "flaky",
                        () =>
                            Ref.updateAndGet(calls, (n) => n + 1).pipe(
                                Effect.flatMap((n) =>
                                    n <= 2
                                        ? Effect.die(new Error("storage down"))
                                        : Effect.void
                                )
                            ),
                    ],
                ]);

                yield* fireDue(flaky, 10, failing);
                expect((yield* timers.due(10)).map((due) => due.id)).toEqual([
                    "a",
                ]);
                expect(failing.get("a")).toMatchObject({
                    kind: "flaky",
                    failures: 1,
                    retryAt: 5_010,
                });

                // Before the wait is over the handler does not run; after it, it does, and the wait doubles.
                yield* fireDue(flaky, 5_000, failing);
                expect(yield* Ref.get(calls)).toBe(1);

                yield* fireDue(flaky, 5_010, failing);
                expect(failing.get("a")).toMatchObject({
                    failures: 2,
                    retryAt: 15_010,
                });

                yield* fireDue(flaky, 15_010, failing);
                expect(yield* Ref.get(calls)).toBe(3);
                expect(failing.size).toBe(0);
                expect(yield* timers.due(15_010)).toEqual([]);
            }).pipe(Effect.provide(MemoryTimers))
    );

    it.effect(
        "fires a failing timer at once in a new runner, as after a restart",
        () =>
            Effect.gen(function* () {
                const timers = yield* Timers;

                yield* timers.schedule(timer("a", "broken", 10));
                yield* fireDue(
                    new Map([["broken", () => Effect.die(new Error("bug"))]]),
                    10
                );

                const fired = yield* Ref.make(false);

                yield* fireDue(
                    new Map([["broken", () => Ref.set(fired, true)]]),
                    11
                );
                expect(yield* Ref.get(fired)).toBe(true);
                expect(yield* timers.due(11)).toEqual([]);
            }).pipe(Effect.provide(MemoryTimers))
    );
});

describe("handler sets", () => {
    it.effect("joins the sets of several modules", () =>
        Effect.gen(function* () {
            const all = yield* combine([
                handlers({ timers: { a: () => Effect.void } }),
                handlers({
                    timers: { b: () => Effect.void },
                    effects: { e: { run: () => Effect.void } },
                }),
            ]);

            expect(Array.from(all.timers.keys())).toEqual(["a", "b"]);
            expect(Array.from(all.effects.keys())).toEqual(["e"]);
        })
    );

    it.effect("does not start when two modules claim one kind", () =>
        Effect.gen(function* () {
            const exit = yield* Effect.exit(
                combine([
                    handlers({ timers: { a: () => Effect.void } }),
                    handlers({ timers: { a: () => Effect.void } }),
                ])
            );

            expect(Exit.isFailure(exit)).toBe(true);
        })
    );
});
