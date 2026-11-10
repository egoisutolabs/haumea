// One attempt of an effect: run its handler, then remove the row, set its retry, or park it.
import { Clock, Duration, Effect } from "effect";
import {
    backoff,
    EffectFailed,
    MAX_EFFECT_ATTEMPTS,
    type EffectHandler,
} from "./effect-handler.ts";
import { PARKED, type EffectQueue, type EffectRow } from "./effect-queue.ts";

/** Run `row` one time with the handler of its kind, and store what became of it in `queue`. */
export const attempt = (
    queue: EffectQueue["Service"],
    kind: string,
    handler: EffectHandler,
    row: EffectRow
) =>
    Effect.gen(function* () {
        const retry = handler.retry ?? ["2 seconds", "1 minute"];
        const most = handler.maxAttempts ?? MAX_EFFECT_ATTEMPTS;

        const first = Duration.toMillis(Duration.fromInputUnsafe(retry[0]));

        // The next attempt waits from the end of this one.
        const after = (wait: number) =>
            Effect.map(Clock.currentTimeMillis, (now) => now + wait);

        // A defect counts as a failed attempt; an interruption, such as a shutdown, leaves the row as it is.
        yield* handler.run(row.payload, row.key, row.attempts).pipe(
            Effect.catchDefect((defect) =>
                Effect.fail(new EffectFailed({ message: String(defect) }))
            ),
            Effect.andThen(queue.complete(row)),
            Effect.catchTags({
                Later: () =>
                    after(first).pipe(
                        Effect.flatMap((due) =>
                            queue.reschedule(row, due, undefined)
                        )
                    ),
                Rejected: (error) =>
                    Effect.logWarning("effect parked", {
                        kind,
                        key: row.key,
                        error: error.message.slice(0, 500),
                    }).pipe(
                        Effect.andThen(
                            queue.reschedule(
                                row,
                                PARKED,
                                error.message.slice(0, 1000)
                            )
                        )
                    ),
                EffectFailed: (error) =>
                    row.attempts + 1 >= most
                        ? Effect.logError(
                              "effect parked after its last attempt",
                              {
                                  kind,
                                  key: row.key,
                                  attempts: row.attempts + 1,
                                  error: error.message.slice(0, 500),
                              }
                          ).pipe(
                              Effect.andThen(
                                  queue.reschedule(
                                      row,
                                      PARKED,
                                      error.message.slice(0, 1000)
                                  )
                              )
                          )
                        : Effect.logWarning("effect failed", {
                              kind,
                              key: row.key,
                              attempts: row.attempts + 1,
                              error: error.message.slice(0, 500),
                          }).pipe(
                              Effect.andThen(
                                  after(backoff(retry, row.attempts))
                              ),
                              Effect.flatMap((due) =>
                                  queue.reschedule(
                                      row,
                                      due,
                                      error.message.slice(0, 1000)
                                  )
                              )
                          ),
            })
        );
    });
