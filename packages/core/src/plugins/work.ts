// Owns the work of a plugin's part as the host holds it. Every function of a part returns an Effect; the plugin's
// host confines it (`declared/host.ts`), and here it becomes work with one failure, which the host joins in its own
// fiber: a deadline and a stop are interruptions, and the part's finalizers run. A function that answers a plain
// value or a promise is refused with one sentence that says what to write.
import { Cause, Effect, Predicate } from "effect";
import { hostError } from "./declared/plain.ts";

/** A function of a plugin failed: its Effect failed or died, or the function threw before it answered one. */
export class PluginFailure extends Cause.UnknownError {}

/** A function of a plugin did not answer by its deadline. The host says so itself: the plugin said nothing. */
export class PluginDeadline extends PluginFailure {}

/** The confined work of one part. Every way it fails is one failure with the cause. */
export type Work<A> = Effect.Effect<A, PluginFailure>;

/** Confined work of a part for the host's own fiber: every way it fails becomes one failure with the cause. */
export const hostWork = <A, E>(work: Effect.Effect<A, E>): Work<A> =>
    work.pipe(
        Effect.catchCause((cause) => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;

            const found = Cause.squash(cause);

            // Work that is this one failure already stays it: the host wraps a part's work at more than one place.
            return Effect.fail(
                found instanceof PluginFailure
                    ? found
                    : hostError(new PluginFailure(realCause(found)))
            );
        })
    );

/**
 * The error a person can read. `Effect.tryPromise(() => promise)` without a `catch` fails with an `UnknownError`
 * that only says where it came from: the promise's own error is its cause, and that is the one to tell.
 */
export const realCause = <Failure>(found: Failure): Failure | Error =>
    found instanceof Cause.UnknownError && found.cause instanceof Error
        ? found.cause
        : found;

/** The kind of a value, in a word an author knows. */
const answered = <Value>(value: Value): string => {
    if (value === null) return "null";

    if (Predicate.isPromiseLike(value)) return "a promise";

    if (Array.isArray(value)) return "a list";

    return value === undefined ? "nothing" : `a ${typeof value}`;
};

/** What to write in place of a plain value or a promise. The same sentence at load, at the first run and in the docs. */
export const WRITE_AN_EFFECT =
    "Write Effect.succeed(value) for a value, Effect.promise(() => promise) for a promise that cannot fail, and Effect.tryPromise(() => promise) for one that can.";

/** A function of a part answered something that is no Effect. */
export class NotAnEffect extends Error {
    constructor(place: string, made: string) {
        super(
            `${place} answered ${made}, not an Effect. Every function of a plugin returns an Effect. ${WRITE_AN_EFFECT}`
        );
        this.name = "NotAnEffect";
    }
}

/**
 * Call a function of a part and take the Effect it answers. A plain value or a promise is a defect with the
 * sentence that says what to write; so is a throw before the function answered. `place` names the function as its
 * author wrote it, such as "`run` of the tool team_ping".
 */
export const asked = <A, E, R>(
    place: string,
    call: () => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
        // The type says an Effect comes back; a plugin in JavaScript can answer anything.
        const made = call();

        return Effect.isEffect(made)
            ? made
            : Effect.die(hostError(new NotAnEffect(place, answered(made))));
    });

/** The work within a deadline in seconds. A late answer is a `PluginDeadline`; the work is interrupted. */
export const within = <A>(work: Work<A>, timeoutSeconds?: number): Work<A> =>
    timeoutSeconds === undefined
        ? work
        : work.pipe(
              Effect.timeout(timeoutSeconds * 1_000),
              Effect.mapError((error) =>
                  error instanceof PluginFailure
                      ? error
                      : hostError(
                            new PluginDeadline(
                                new Error(
                                    `Deadline passed after ${timeoutSeconds} seconds.`
                                )
                            )
                        )
              )
          );

/** The text of a failure: the plugin's own error when it is one, not the host's wrapper. */
export const causeText = <Failure>(failure: Failure): string => {
    const cause = failure instanceof PluginFailure ? failure.cause : failure;

    return cause instanceof Error ? cause.message : String(cause);
};

/**
 * Call a bound function of a part and run its work within a deadline. The host calls every function of a plugin
 * through this: a throw before the function answered is the same one failure as work that failed.
 */
export const ran = <A>(call: () => Work<A>, timeoutSeconds?: number): Work<A> =>
    within(hostWork(asked("A function of the plugin", call)), timeoutSeconds);
