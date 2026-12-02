// The health board (dsh `infra/health.ts`): each background part reports its own state under its name, and the
// operator's dashboard reads them all. A part that fails says so here instead of stopping in silence.
import { Clock, Context, Effect, Layer, Ref } from "effect";

/**
 * The state of one part, a line for a person, and since when.
 * - `error`: a part of haumea itself does not run, such as a background loop that died. A restart may repair it,
 *   so `/health` answers 503.
 * - `degraded`: haumea runs, and something it depends on or owes does not: a tool server that is down, an effect
 *   or a timer that keeps failing. A restart does not repair that, so `/health` still answers 200 and names it.
 */
export interface Health {
    readonly state: "ok" | "degraded" | "error";
    readonly detail: string;
    /** When the part came into this state, in epoch milliseconds. */
    readonly since: number;
}

/** The board. Each name has one writer: the part that owns it. */
export class HealthBoard extends Context.Service<
    HealthBoard,
    {
        /** Report the state of the part `name`. `since` stays while the state does not change. */
        readonly report: (
            name: string,
            state: Health["state"],
            detail: string
        ) => Effect.Effect<void>;
        readonly all: Effect.Effect<Readonly<Record<string, Health>>>;
    }
>()("haumea/HealthBoard") {
    static readonly layer = Layer.effect(
        HealthBoard,
        Effect.gen(function* () {
            const entries = yield* Ref.make<Readonly<Record<string, Health>>>(
                {}
            );

            return {
                report: (name, state, detail) =>
                    Effect.gen(function* () {
                        const now = yield* Clock.currentTimeMillis;

                        yield* Ref.update(entries, (all) => ({
                            ...all,
                            [name]: {
                                state,
                                detail,
                                since:
                                    all[name]?.state === state
                                        ? all[name].since
                                        : now,
                            },
                        }));
                    }),
                all: Ref.get(entries),
            };
        })
    );
}

/** How long a part that failed waits before it starts again. */
export const RESTART_AFTER = "5 seconds";

/**
 * What the board says of a background part that stopped with a fault. A sentence for a person: the board is read
 * by the dashboard, by `/health` and by the start banner, and the cause, which may be a stack, stays in the log.
 */
export const STOPPED_DETAIL = `This part stopped with a fault. haumea starts it again by itself after ${RESTART_AFTER}; the cause is in haumea's log.`;

/**
 * Run a background loop for ever under the board: it is `ok` while it runs. When it dies, the board and the log say
 * why, and it starts again after a wait (dsh: a pass that throws becomes health, not a silent stop). The loops read
 * durable records, so a new start goes on where the records are.
 */
export const supervised = <E, R>(
    name: string,
    loop: Effect.Effect<unknown, E, R>
): Effect.Effect<never, never, R | HealthBoard> =>
    Effect.gen(function* () {
        const board = yield* HealthBoard;

        return yield* board.report(name, "ok", "running").pipe(
            Effect.andThen(loop),
            Effect.andThen(
                Effect.logWarning("background loop ended; it starts again", {
                    loop: name,
                })
            ),
            Effect.catchCause((cause) =>
                Effect.logError("background loop failed", {
                    loop: name,
                    cause,
                }).pipe(
                    Effect.andThen(board.report(name, "error", STOPPED_DETAIL))
                )
            ),
            Effect.andThen(Effect.sleep(RESTART_AFTER)),
            Effect.forever
        );
    });
