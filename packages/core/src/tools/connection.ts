// One tool server's connection, kept usable for as long as haumea runs: a connection that broke (a child process
// that ended, a transport that closed) is opened again by the next call that needs it.
import {
    Clock,
    Data,
    Duration,
    Effect,
    Exit,
    Result,
    Scope,
    Semaphore,
} from "effect";

/** The server has no connection now, and a new one could not be opened. */
export class NotConnected extends Data.TaggedError("NotConnected")<{
    readonly server: string;
    readonly message: string;
}> {}

/** How long after a failed try to connect the next call tries again. Calls in between fail at once. */
export const RECONNECT_AFTER = Duration.seconds(10);

export interface ConnectionOptions<C, E, R> {
    readonly server: string;
    /** Open a connection. Closing the scope closes it. */
    readonly open: Effect.Effect<C, E, Scope.Scope | R>;
    /** The words of a failure, for a person and for the model. */
    readonly reason: (error: E) => string;
    /** Whether a failed call means the connection itself is gone. */
    readonly broken: (error: E) => boolean;
    /** How long after a failed try to connect the next call tries again. The default is `RECONNECT_AFTER`. */
    readonly retryAfter?: Duration.Duration;
    /** Tell the health board about the connection. */
    readonly report: (
        state: "ok" | "degraded",
        detail: string
    ) => Effect.Effect<void>;
}

export interface Connection<C, E> {
    /**
     * Run one call on the connection. A call that fails because the connection is gone is not run again, as its
     * effect is unknown; the connection closes, and the next call opens a new one.
     */
    readonly use: <A>(
        call: (client: C) => Effect.Effect<A, E>
    ) => Effect.Effect<A, E | NotConnected>;
}

interface Open<C> {
    readonly client: C;
    readonly scope: Scope.Closeable;
}

/**
 * Keep the connection of one server. It opens at the first call; the connections it opens close with the scope
 * this runs in.
 */
export const connection = <C, E, R = never>(
    options: ConnectionOptions<C, E, R>
): Effect.Effect<Connection<C, E>, never, Scope.Scope | R> =>
    Effect.gen(function* () {
        const { server, broken, reason, report } = options;
        const parent = yield* Scope.Scope;
        const context = yield* Effect.context<R>();

        // The connection's own scope is the nearest one, so closing it closes the connection, not this holder.
        const openIn = (scope: Scope.Scope) =>
            options.open.pipe(
                Scope.provide(scope),
                Effect.provideContext(context)
            );

        const lock = yield* Semaphore.make(1);
        let current: Open<C> | undefined;
        let failedAt: number | undefined;
        let failure = "";

        const drop = (stale: Open<C>, why: string) =>
            Effect.suspend(() => {
                if (current !== stale) return Effect.void;

                current = undefined;

                return Scope.close(stale.scope, Exit.void).pipe(
                    Effect.andThen(
                        report(
                            "degraded",
                            `the connection broke: ${why.slice(0, 300)}`
                        )
                    ),
                    Effect.andThen(
                        Effect.logWarning("tool server connection broke", {
                            server,
                            error: why.slice(0, 500),
                        })
                    )
                );
            }).pipe(Semaphore.withPermit(lock));

        // One caller connects; the others wait for its result. After a failed try, calls fail at once for a while.
        const connected = Effect.gen(function* () {
            if (current !== undefined) return current;

            const now = yield* Clock.currentTimeMillis;

            if (
                failedAt !== undefined &&
                now - failedAt <
                    Duration.toMillis(options.retryAfter ?? RECONNECT_AFTER)
            )
                return yield* new NotConnected({ server, message: failure });

            const scope = yield* Scope.fork(parent);
            const opened = yield* Effect.result(openIn(scope));

            if (Result.isFailure(opened)) {
                yield* Scope.close(scope, Exit.void);
                failedAt = now;
                failure = `The tool server ${server} is not connected: ${reason(opened.failure).slice(0, 300)}`;
                yield* report("degraded", failure);

                return yield* new NotConnected({ server, message: failure });
            }

            failedAt = undefined;
            current = { client: opened.success, scope };
            yield* report("ok", "connected");
            yield* Effect.logInfo("tool server connected", { server });

            return current;
        }).pipe(Semaphore.withPermit(lock));

        return {
            use: (call) =>
                Effect.flatMap(connected, (held) =>
                    call(held.client).pipe(
                        Effect.tapError((error) =>
                            broken(error)
                                ? drop(held, reason(error))
                                : Effect.void
                        )
                    )
                ),
        };
    });
