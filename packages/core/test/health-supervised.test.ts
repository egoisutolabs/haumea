// A background part that stops with a fault says so on the health board in a sentence for a person, keeps the
// cause in the log, and starts again by itself.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Logger, Ref } from "effect";
import { TestClock } from "effect/testing";
import { HealthBoard, STOPPED_DETAIL, supervised } from "../src/core/health.ts";

describe("a supervised background part", () => {
    it.effect(
        "reports a sentence when it stops, never the raw failure, and runs again after the wait",
        () =>
            Effect.gen(function* () {
                const board = yield* HealthBoard;
                const runs = yield* Ref.make(0);
                const logged: Array<unknown> = [];

                // The first run dies with a text that looks like a stack; the second keeps running.
                const loop = Ref.updateAndGet(runs, (count) => count + 1).pipe(
                    Effect.flatMap((count) =>
                        count === 1
                            ? Effect.die(
                                  new Error(
                                      "SQLITE_BUSY\n    at step (store.ts:1)"
                                  )
                              )
                            : Effect.never
                    )
                );

                const fiber = yield* Effect.forkChild(
                    supervised("timers", loop).pipe(
                        Effect.provide(
                            Logger.layer([
                                Logger.make(({ message }) => {
                                    logged.push(message);
                                }),
                            ])
                        )
                    )
                );

                yield* Effect.yieldNow;

                const stopped = (yield* board.all)["timers"];

                expect(stopped).toMatchObject({
                    state: "error",
                    detail: STOPPED_DETAIL,
                });
                expect(STOPPED_DETAIL).toBe(
                    "This part stopped with a fault. haumea starts it again by itself after 5 seconds; the cause is in haumea's log."
                );
                // The cause is in the log line, with the part's name.
                expect(JSON.stringify(logged)).toContain(
                    "background loop failed"
                );

                yield* TestClock.adjust("5 seconds");
                expect((yield* board.all)["timers"]).toMatchObject({
                    state: "ok",
                    detail: "running",
                });
                expect(yield* Ref.get(runs)).toBe(2);

                yield* Fiber.interrupt(fiber);
            }).pipe(Effect.provide(HealthBoard.layer))
    );
});
