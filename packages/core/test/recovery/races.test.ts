// Halt and recovery share one outcome owner, including cancellation and partial halt writes.
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { interruptCutCalls } from "../../src/executor/reconcile.ts";
import { recoveryFixture } from "./fixture.ts";

it.effect(
    "a halt arriving during reconciliation cannot overwrite its confirmed result",
    () =>
        Effect.gen(function* () {
            const entered = yield* Deferred.make<void>();
            const release = yield* Deferred.make<void>();

            const h = yield* recoveryFixture("auto", {
                before: () =>
                    Deferred.succeed(entered, undefined).pipe(
                        Effect.andThen(Deferred.await(release)),
                        Effect.as(undefined)
                    ),
                after: () => Effect.void,
            });

            yield* h.seed();
            const recovery = yield* h.recover().pipe(Effect.forkChild);
            yield* Deferred.await(entered);

            const halt = yield* interruptCutCalls({
                journal: h.journal,
                lock: h.lock,
                ticketId: h.ticket.id,
                record: (cut) => h.raw.recordUncertain(h.ticket.id, cut),
            }).pipe(Effect.forkChild);

            yield* Effect.yieldNow;
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(recovery);
            yield* Fiber.join(halt);
            expect(
                (yield* h.store.ticket(h.ticket.id))?.uncertain ?? []
            ).toEqual([]);
            expect(
                (yield* h.journal.outcome(h.ticket.id, "cut"))?.text
            ).toContain("host confirmed");
            expect(h.counts()).toEqual({ runs: 0, lookups: 1 });
        })
);

it.effect(
    "recovery closes uncertainty left by a crash inside halt before its Journal write",
    () =>
        Effect.gen(function* () {
            const h = yield* recoveryFixture();
            yield* h.seed(true);

            const lost = yield* interruptCutCalls({
                journal: h.journal,
                lock: h.lock,
                ticketId: h.ticket.id,
                record: (cut) =>
                    h.raw
                        .recordUncertain(h.ticket.id, cut)
                        .pipe(
                            Effect.andThen(
                                Effect.die("lost before interrupted outcome")
                            )
                        ),
            }).pipe(Effect.exit);

            expect(lost._tag).toBe("Failure");
            expect(
                yield* h.journal.outcome(h.ticket.id, "cut")
            ).toBeUndefined();
            expect(
                (yield* h.store.ticket(h.ticket.id))?.uncertain?.[0]?.checkedAt
            ).toBeUndefined();
            yield* h.recover();
            expect(
                (yield* h.store.ticket(h.ticket.id))?.uncertain?.[0]?.checkedAt
            ).toBeDefined();
            expect(h.counts()).toEqual({ runs: 0, lookups: 1 });
        })
);

it.effect(
    "a lost recovery releases its owner so halt and the next recovery can settle",
    () =>
        Effect.gen(function* () {
            const entered = yield* Deferred.make<void>();
            let waiting = true;

            const h = yield* recoveryFixture("auto", {
                before: () =>
                    waiting
                        ? Deferred.succeed(entered, undefined).pipe(
                              Effect.andThen(Effect.never)
                          )
                        : Effect.succeed(undefined),
                after: () => Effect.void,
            });

            yield* h.seed();
            const recovery = yield* h.recover().pipe(Effect.forkChild);
            yield* Deferred.await(entered);
            yield* Fiber.interrupt(recovery);
            waiting = false;
            yield* interruptCutCalls({
                journal: h.journal,
                lock: h.lock,
                ticketId: h.ticket.id,
                record: (cut) => h.raw.recordUncertain(h.ticket.id, cut),
            });
            yield* h.recover();
            expect(
                (yield* h.store.ticket(h.ticket.id))?.uncertain?.[0]?.checkedAt
            ).toBeDefined();
            expect(h.counts()).toEqual({ runs: 0, lookups: 1 });
        })
);
