// The timer store port: a durable wake-up, and where the timers are kept.
import { Context, type Effect } from "effect";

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
