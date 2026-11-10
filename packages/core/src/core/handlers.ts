// Handler sets: each module that schedules a timer kind or queues an effect kind publishes the handlers of its kinds.
// The runtime (`packages/core/src/app/runtime.ts`) combines them, so no entry point picks kinds by hand and none is left out.
import { Effect } from "effect";
import type { EffectHandler } from "./effects.ts";
import type { TimerHandler } from "./timers.ts";

/** The handlers of the timer kinds and effect kinds that one module owns. */
export interface Handlers {
    readonly timers: ReadonlyMap<string, TimerHandler>;
    readonly effects: ReadonlyMap<string, EffectHandler>;
}

/** The parts of a handler set, by kind. */
export interface HandlerParts {
    readonly timers?: Readonly<Record<string, TimerHandler>>;
    readonly effects?: Readonly<Record<string, EffectHandler>>;
}

/** A handler set from its parts. */
export const handlers = (parts: HandlerParts): Handlers => ({
    timers: new Map(Object.entries(parts.timers ?? {})),
    effects: new Map(Object.entries(parts.effects ?? {})),
});

const joined = <A>(
    maps: ReadonlyArray<ReadonlyMap<string, A>>,
    what: string
): Effect.Effect<ReadonlyMap<string, A>> =>
    Effect.gen(function* () {
        const all = new Map<string, A>();

        for (const map of maps)
            for (const [kind, handler] of map) {
                if (all.has(kind))
                    return yield* Effect.die(
                        new Error(`two handlers for the ${what} kind ${kind}`)
                    );

                all.set(kind, handler);
            }

        return all;
    });

/** One handler set of several. Two modules that claim the same kind are a wiring defect: the runtime does not start. */
export const combine = (sets: ReadonlyArray<Handlers>) =>
    Effect.gen(function* () {
        const timers = yield* joined(
            sets.map((set) => set.timers),
            "timer"
        );

        const effects = yield* joined(
            sets.map((set) => set.effects),
            "effect"
        );

        return { timers, effects } satisfies Handlers;
    });
