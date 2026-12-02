// Timers: durable wake-ups, such as the expiry of an Approval. A timer that is due after a restart still fires. This
// file holds the timer store port (where the timers are kept), that store in memory, and the service.
import { Context, Effect, Layer, Ref, Clock, Duration, Exit } from "effect";

/** One timer. `kind` selects its handler; `payload` is the handler's data, as JSON text. */
export interface Timer {
    readonly id: string;
    readonly kind: string;
    readonly at: number;
    readonly payload: string;
}

/** The store of timers. The runner (`runTimers`) fires the due ones. */
export class Timers extends Context.Service<
    Timers,
    {
        /** Set a timer. A timer with the same id is replaced. */
        readonly schedule: (timer: Timer) => Effect.Effect<void>;
        /** Remove a timer. Removing a timer that is not there has no effect. */
        readonly cancel: (id: string) => Effect.Effect<void>;
        /**
         * The timers that are due at `now`, earliest first. They stay stored until `complete`, so a crash
         * while a handler runs fires the timer again after the restart.
         */
        readonly due: (now: number) => Effect.Effect<ReadonlyArray<Timer>>;
        /**
         * Remove a fired timer after its handler ended. A timer that a handler set again (same id, other
         * time or payload) stays.
         */
        readonly complete: (timer: Timer) => Effect.Effect<void>;
    }
>()("haumea/Timers") {}

/** Timers in memory, for tests and local runs. A restart loses them. */
export const MemoryTimers = Layer.effect(
    Timers,
    Effect.gen(function* () {
        const timers = yield* Ref.make<ReadonlyMap<string, Timer>>(new Map());

        return {
            schedule: (timer) =>
                Ref.update(timers, (map) => new Map(map).set(timer.id, timer)),
            cancel: (id) =>
                Ref.update(timers, (map) => {
                    const next = new Map(map);

                    next.delete(id);

                    return next;
                }),
            due: (now) =>
                Effect.map(Ref.get(timers), (map) =>
                    Array.from(map.values())
                        .filter((timer) => timer.at <= now)
                        .sort((left, right) => left.at - right.at)
                ),
            complete: (timer) =>
                Ref.update(timers, (map) => {
                    const stored = map.get(timer.id);

                    if (
                        stored === undefined ||
                        stored.at !== timer.at ||
                        stored.payload !== timer.payload
                    )
                        return map;

                    const next = new Map(map);

                    next.delete(timer.id);

                    return next;
                }),
        };
    })
);

/**
 * A handler for one kind of timer. A timer can fire again after a crash, and after a failure of its own handler, so
 * a handler must be idempotent.
 */
export type TimerHandler = (timer: Timer) => Effect.Effect<void>;

const TICK = Duration.seconds(1);

/** The first and the longest wait before a timer whose handler failed fires again. */
export const TIMER_RETRY = ["5 seconds", "5 minutes"] as const;

/** A timer whose handler failed: how often in a row, when it fires next, and the last failure. */
export interface FailingTimer {
    readonly kind: string;
    readonly failures: number;
    readonly retryAt: number;
    readonly error: string;
}

/**
 * The failing timers of one runner, by timer id. It is kept in memory only: the timer itself stays stored until its
 * handler ends, so a restart fires it again at once (invariant 8).
 */
export type FailingTimers = Map<string, FailingTimer>;

const retryWait = (failures: number): number =>
    Math.min(
        Duration.toMillis(Duration.fromInputUnsafe(TIMER_RETRY[1])),
        Duration.toMillis(Duration.fromInputUnsafe(TIMER_RETRY[0])) *
            2 ** Math.min(failures - 1, 16)
    );

/**
 * Fire the timers due at `at`, each by the handler of its kind, and remove each after its handler ended (a crash
 * before that fires it again). A timer whose handler failed stays stored and fires again after a wait that doubles
 * (`TIMER_RETRY`); `failing` holds those waits. A timer whose kind has no handler stays stored, to fire once a
 * handler exists (invariant 8). Answers the kinds that had no handler.
 */
export const fireDue = (
    handlers: ReadonlyMap<string, TimerHandler>,
    at: number,
    failing: FailingTimers = new Map()
) =>
    Effect.gen(function* () {
        const timers = yield* Timers;
        const unknown = new Set<string>();
        const due = yield* timers.due(at);
        const stored = new Set(due.map((timer) => timer.id));

        // A failing timer that is gone (cancelled, or set again for later) is no longer failing.
        for (const id of failing.keys())
            if (!stored.has(id)) failing.delete(id);

        for (const timer of due) {
            const handler = handlers.get(timer.kind);

            if (handler === undefined) {
                unknown.add(timer.kind);
                continue;
            }

            if ((failing.get(timer.id)?.retryAt ?? 0) > at) continue;

            const exit = yield* Effect.exit(handler(timer));

            if (Exit.isSuccess(exit)) {
                failing.delete(timer.id);
                yield* timers.complete(timer);
                continue;
            }

            const failures = (failing.get(timer.id)?.failures ?? 0) + 1;

            failing.set(timer.id, {
                kind: timer.kind,
                failures,
                retryAt: at + retryWait(failures),
                error: String(exit.cause).slice(0, 500),
            });
            yield* Effect.logWarning("timer handler failed; it fires again", {
                kind: timer.kind,
                id: timer.id,
                failures,
                cause: exit.cause,
            });
        }

        return Array.from(unknown);
    });

/**
 * Fire the due timers for ever, one second apart. Run it in a forked fiber. A kind with no handler is logged one
 * time; its timers wait. After each tick `report` gets the failing timers, for the health board.
 */
export const runTimers = <R = never>(
    handlers: ReadonlyMap<string, TimerHandler>,
    report: (
        failing: ReadonlyArray<FailingTimer>
    ) => Effect.Effect<void, never, R> = () => Effect.void
) =>
    Effect.gen(function* () {
        const warned = new Set<string>();
        const failing: FailingTimers = new Map();

        const tick = Effect.gen(function* () {
            const unknown = yield* fireDue(
                handlers,
                yield* Clock.currentTimeMillis,
                failing
            );

            for (const kind of unknown.filter((kind) => !warned.has(kind))) {
                warned.add(kind);
                yield* Effect.logWarning("no timer handler; kept", kind);
            }

            yield* report(Array.from(failing.values()));
        });

        return yield* tick.pipe(
            Effect.andThen(Effect.sleep(TICK)),
            Effect.forever
        );
    });
