// The effect queue port: the durable queue of effects, and the rows it holds.
import { Context, type Effect, type Queue } from "effect";

/** One queued effect. `seq` keeps its queue position; `generation` grows when its payload is replaced. */
export interface EffectRow {
    readonly kind: string;
    readonly key: string;
    readonly payload: string;
    readonly seq: number;
    readonly generation: number;
    /** Failed attempts since the payload was last set. */
    readonly attempts: number;
    /** When it may run next, in epoch milliseconds. */
    readonly due: number;
}

/** A stored effect as the operator's dashboard shows it. `error` is empty while no attempt failed. */
export interface ListedEffect extends EffectRow {
    readonly error: string;
}

/** The `due` of a parked effect: it never comes due by time. */
export const PARKED = Number.MAX_SAFE_INTEGER;

/**
 * The durable queue of effects. Call `enqueue` inside the `Store.transact` of the decision that needs the effect, so
 * both commit together. A key is unique for its kind: enqueuing it again replaces the payload of a waiting effect.
 */
export class EffectQueue extends Context.Service<
    EffectQueue,
    {
        readonly enqueue: (
            kind: string,
            key: string,
            payload: string
        ) => Effect.Effect<void>;
        /** Remove a waiting effect. An attempt that runs already ends normally. */
        readonly cancel: (kind: string, key: string) => Effect.Effect<void>;
        /** Whether an effect of `kind` (and `key`) waits. */
        readonly pending: (
            kind: string,
            key?: string
        ) => Effect.Effect<boolean>;
        /** Run the parked effects again (all, or those of `kind`), at once. */
        readonly unpark: (kind?: string) => Effect.Effect<void>;
        /** The keys of the parked effects of `kind`. */
        readonly parked: (kind: string) => Effect.Effect<ReadonlyArray<string>>;
        /**
         * The effects of `kind` in queue order, at most `limit`. A parked effect is not one of them. With `dueBy`,
         * only those that may run by then, so effects that wait for a retry do not fill the page (dsh).
         */
        readonly rows: (
            kind: string,
            limit: number,
            dueBy?: number
        ) => Effect.Effect<ReadonlyArray<EffectRow>>;
        /** Every stored effect, parked ones too, in queue order, each with its last error: for a person to read. */
        readonly listed: Effect.Effect<ReadonlyArray<ListedEffect>>;
        /** Remove an effect after its attempt, only if its payload did not change since (`seq` and `generation`). */
        readonly complete: (row: EffectRow) => Effect.Effect<void>;
        /** Set when an effect runs next. `failed` counts one more failed attempt and keeps its error. */
        readonly reschedule: (
            row: EffectRow,
            due: number,
            failed: string | undefined
        ) => Effect.Effect<void>;
        /** A signal that fires when an effect is enqueued, so the dispatcher does not wait for its tick. */
        readonly wake: Queue.Queue<void>;
    }
>()("haumea/EffectQueue") {}
