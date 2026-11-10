// How one kind of effect runs: the handler, the ways its attempt can end, and its retry policy.
import { Data, Duration, type Effect } from "effect";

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
