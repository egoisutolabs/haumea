// Owns the fiber a plugin's code runs on. The context of an Effect is the context of the fiber that runs it, and
// Effect lets any code read the running fiber and its context (`Effect.context()`, `Fiber.getCurrent()`). So a
// plugin's code never runs on a fiber of the host: its Effects run on a root fiber that was made with the confined
// context and has no parent, and its plain functions run inside a fiber that holds nothing. A fiber that a plugin
// keeps a reference to never gets the host's context later, because it never was the host's fiber.
import { type Context, Effect, Fiber } from "effect";

/** Services whose requirements were checked when the part was declared. The host holds them without their type. */
// oxlint-disable-next-line typescript/no-explicit-any -- the requirement of a declared part is checked at its declaration; a list of parts has no one type for them
export type Erased = any;

/**
 * Run `work` on a root fiber of its own that has exactly `context`, and answer how it ended. The caller waits for
 * it in its own fiber: an interruption of the caller interrupts the work and waits for its finalizers.
 */
export const apart = <A, E>(
    context: Context.Context<never>,
    work: Effect.Effect<A, E, Erased>
): Effect.Effect<A, E> =>
    Effect.suspend(() => {
        // SAFETY: what the work requires was checked where its part was declared; a service that the context
        // lacks is a missing-service defect of the work.
        const fiber = Effect.runForkWith(context)<A, E>(
            work as Effect.Effect<A, E>
        );

        // A fiber runs at once until its first wait: work that never waits has ended here, and its caller goes on
        // without a wait of its own, so `Effect.runSync` of the caller still works.
        const ended = fiber.pollUnsafe();

        if (ended !== undefined) return ended;

        return Fiber.await(fiber).pipe(
            Effect.onInterrupt(() => Fiber.interrupt(fiber)),
            Effect.flatMap((exit) => exit)
        );
    });

/**
 * Call a plain function of a plugin inside a fiber that holds nothing, and answer what it answered. What it throws
 * is thrown here. `Fiber.getCurrent()` inside the call is that empty fiber, whatever fiber of the host calls.
 */
export const apartSync = <A>(call: () => A): A =>
    Effect.runSync(Effect.sync(call));
