// Tests of the worker slots: a run that waits for a person does not hold a slot, and no slot is lost or doubled.
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Ref } from "effect";
import { workerSlots, type SlotHolder } from "../src/executor/slots.ts";

const holder = (): SlotHolder => ({ slot: false, waits: 0 });

/** How many of `count` works run at the same moment, at most, when each takes a slot. */
const mostAtOnce = (
    slots: Effect.Success<ReturnType<typeof workerSlots>>,
    count: number
) =>
    Effect.gen(function* () {
        const now = yield* Ref.make(0);
        const most = yield* Ref.make(0);

        const work = Ref.updateAndGet(now, (n) => n + 1).pipe(
            Effect.flatMap((n) => Ref.update(most, (m) => Math.max(m, n))),
            Effect.andThen(Effect.yieldNow),
            Effect.andThen(Ref.update(now, (n) => n - 1))
        );

        yield* Effect.forEach(
            Array.from({ length: count }),
            () => slots.during(holder(), work),
            { concurrency: "unbounded", discard: true }
        );

        return yield* Ref.get(most);
    });

describe("worker slots", () => {
    it.effect(
        "a run that waits for an approval lets another Ticket work, and works on after the answer",
        () =>
            Effect.gen(function* () {
                const slots = yield* workerSlots(1);
                const answer = yield* Deferred.make<string>();
                const asked = yield* Deferred.make<void>();
                const first = holder();

                const waiting = yield* slots
                    .during(
                        first,
                        Deferred.succeed(asked, undefined).pipe(
                            Effect.andThen(
                                slots.outside(first, Deferred.await(answer))
                            ),
                            // After the answer the run holds a slot again.
                            Effect.map((verdict) => `${verdict}:${first.slot}`)
                        )
                    )
                    .pipe(Effect.forkChild);

                yield* Deferred.await(asked);

                // The only slot is free while the first run waits: a second run gets it at once.
                expect(
                    yield* slots
                        .during(holder(), Effect.succeed("second ran"))
                        .pipe(Effect.timeout("1 second"))
                ).toBe("second ran");

                yield* Deferred.succeed(answer, "approve");
                expect(yield* Fiber.join(waiting)).toBe("approve:true");
                expect(first.slot).toBe(false);
                expect(yield* mostAtOnce(slots, 4)).toBe(1);
            })
    );

    it.effect(
        "a stop during the wait, and several waiting calls of one run, leave the number of slots as it was",
        () =>
            Effect.gen(function* () {
                const slots = yield* workerSlots(2);
                const stopped = holder();
                const asked = yield* Deferred.make<void>();

                const cut = yield* slots
                    .during(
                        stopped,
                        Deferred.succeed(asked, undefined).pipe(
                            Effect.andThen(slots.outside(stopped, Effect.never))
                        )
                    )
                    .pipe(Effect.forkChild);

                yield* Deferred.await(asked);
                yield* Fiber.interrupt(cut);

                // A script's two calls wait at once and come back one after the other.
                const script = holder();
                const one = yield* Deferred.make<void>();
                const two = yield* Deferred.make<void>();

                yield* slots.during(
                    script,
                    Effect.all(
                        [
                            slots.outside(script, Deferred.await(one)),
                            slots.outside(script, Deferred.await(two)),
                            Deferred.succeed(one, undefined).pipe(
                                Effect.andThen(Effect.yieldNow),
                                Effect.andThen(Deferred.succeed(two, undefined))
                            ),
                        ],
                        { concurrency: "unbounded" }
                    )
                );

                expect(yield* mostAtOnce(slots, 6)).toBe(2);
            })
    );
});
