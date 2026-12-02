// Durable effects: what haumea must do after a decision, stored in the decision's transaction and done after it. A port
// of dsh-superagent's `app/effects.ts` to Effect. This file holds how one kind of effect runs (its handler, the ways an
// attempt can end, its retry policy), one attempt (run the handler, then remove the row, set its retry, or park it),
// and the service. The queue port is `effect/queue.ts`.
import { Data, Duration, Effect, Clock, FiberSet, Queue } from "effect";
import { PARKED, EffectQueue, type EffectRow } from "./effect/queue.ts";

export { MemoryEffects } from "./effect/queue.ts";

export {
    EffectQueue,
    PARKED,
    type EffectRow,
    type ListedEffect,
} from "./effect/queue.ts";

/** The effect cannot run now, such as when its Source is off. It runs again later, without counting a failure. */
export class Later extends Data.TaggedError("Later")<{
    readonly reason: string;
}> {}

/**
 * The payload itself was refused, such as arguments the far side rejects. The effect counts the failure and parks,
 * with its payload and no timer, until `unpark` or the next start, which may run fixed code (dsh `Rejected`).
 */
export class Rejected extends Data.TaggedError("Rejected")<{
    readonly message: string;
}> {}

/** An attempt failed. The effect runs again with backoff, and parks after its last attempt. */
export class EffectFailed extends Data.TaggedError("EffectFailed")<{
    readonly message: string;
}> {}

/** How one kind of effect runs. */
export interface EffectHandler {
    /** Run one effect. `attempts` counts its failed attempts before this one. */
    readonly run: (
        payload: string,
        key: string,
        attempts: number
    ) => Effect.Effect<void, Later | EffectFailed | Rejected>;
    /** How many may run at once. 0 holds the kind. */
    readonly limit?: number;
    /** The first and the longest wait after a failure. */
    readonly retry?: readonly [Duration.Input, Duration.Input];
    /** One at a time in queue order: a failed one holds back the later ones of its kind. */
    readonly ordered?: boolean;
    /** After this many failed attempts the effect parks. The default is `MAX_EFFECT_ATTEMPTS`. */
    readonly maxAttempts?: number;
}

/**
 * How often an effect fails before it parks. dsh retries for ever; haumea stops, because an effect that failed this
 * often will not work by itself, and one of an ordered kind holds back every later one. A parked effect is listed
 * on the dashboard, and runs again when a person asks or at the next start.
 */
export const MAX_EFFECT_ATTEMPTS = 30;

/** The wait after `attempts` failures: the first wait, doubled after each failure, up to the longest. */
export const backoff = (
    retry: readonly [Duration.Input, Duration.Input],
    attempts: number
): number =>
    Math.min(
        Duration.toMillis(Duration.fromInputUnsafe(retry[1])),
        Duration.toMillis(Duration.fromInputUnsafe(retry[0])) *
            2 ** Math.min(attempts, 16)
    );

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

const TICK = Duration.seconds(1);

/**
 * Run the queued effects for ever: each kind with its handler, its limit and its retry policy. Run it in a forked fiber.
 * An attempt that a shutdown cuts leaves its row, so it runs again at the next start.
 */
export const runEffects = (handlers: ReadonlyMap<string, EffectHandler>) =>
    Effect.gen(function* () {
        const queue = yield* EffectQueue;
        const attempts = yield* FiberSet.make();

        // A start runs parked effects again: the code that refused them may be fixed now.
        yield* queue.unpark();
        const running = new Map<string, Set<string>>();

        // An attempt that ends, however it ends, frees its place and wakes the dispatcher.
        const started = (
            kind: string,
            handler: EffectHandler,
            row: EffectRow
        ) =>
            attempt(queue, kind, handler, row).pipe(
                Effect.ensuring(
                    Effect.sync(() => running.get(kind)?.delete(row.key)).pipe(
                        Effect.andThen(Queue.offer(queue.wake, undefined))
                    )
                )
            );

        const dispatch = Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;

            for (const [kind, handler] of handlers) {
                const busy = running.get(kind) ?? new Set<string>();

                running.set(kind, busy);

                const limit =
                    handler.ordered === true
                        ? Math.min(1, handler.limit ?? 1)
                        : (handler.limit ?? 1);

                // An ordered kind waits behind its oldest row, even when that row is not due yet. Any other kind
                // reads only due rows: effects that wait for a retry must not hide the due ones behind them.
                const rows =
                    handler.ordered === true
                        ? yield* queue.rows(kind, 1)
                        : yield* queue.rows(kind, 16 + busy.size, now);

                const ready =
                    handler.ordered === true && busy.size > 0
                        ? []
                        : rows.filter(
                              (row) => row.due <= now && !busy.has(row.key)
                          );

                let room = limit - busy.size;

                for (const row of ready) {
                    if (room-- <= 0) break;

                    busy.add(row.key);
                    yield* FiberSet.run(attempts, started(kind, handler, row));
                }
            }
        });

        // Dispatch at each enqueue or finished attempt, and at least once a second for due retries.
        return yield* dispatch.pipe(
            Effect.andThen(
                Queue.take(queue.wake).pipe(
                    Effect.timeoutOption(TICK),
                    Effect.asVoid
                )
            ),
            Effect.forever
        );
    });
