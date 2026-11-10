// Durable effects: what haumea must do after a decision, stored in the decision's transaction and done after it.
// A port of dsh-superagent's `app/effects.ts` to Effect.
import { Clock, Duration, Effect, FiberSet, Queue } from "effect";
import { attempt } from "./effect-attempt.ts";
import type { EffectHandler } from "./effect-handler.ts";
import { EffectQueue, type EffectRow } from "./effect-queue.ts";

export {
    backoff,
    EffectFailed,
    Later,
    MAX_EFFECT_ATTEMPTS,
    Rejected,
    type EffectHandler,
} from "./effect-handler.ts";

export { MemoryEffects } from "./effect-memory.ts";

export {
    EffectQueue,
    PARKED,
    type EffectRow,
    type ListedEffect,
} from "./effect-queue.ts";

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
