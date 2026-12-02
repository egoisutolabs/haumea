// The recovery lock: one lock for each Ticket, shared by the stop and the recovery of its tool calls.
import { Effect, Semaphore } from "effect";

/**
 * One lock for each Ticket. A stop and a recovery of one Ticket both write Journal outcomes of the same calls, so
 * they take turns: a stop that arrives during a recovery cannot overwrite a result the recovery confirmed.
 */
export interface RecoveryLock {
    readonly holding: <A>(
        ticketId: string,
        work: Effect.Effect<A>
    ) => Effect.Effect<A>;
}

/** The recovery locks of one agent runtime. A Ticket's lock is dropped when nobody holds or waits for it. */
export const newRecoveryLock = (): RecoveryLock => {
    const locks = new Map<
        string,
        { readonly lock: Semaphore.Semaphore; users: number }
    >();

    return {
        holding: (ticketId, work) =>
            Effect.suspend(() => {
                const entry = locks.get(ticketId) ?? {
                    lock: Semaphore.makeUnsafe(1),
                    users: 0,
                };

                locks.set(ticketId, entry);
                entry.users++;

                return work.pipe(
                    Semaphore.withPermit(entry.lock),
                    Effect.ensuring(
                        Effect.sync(() => {
                            entry.users--;

                            if (entry.users === 0) locks.delete(ticketId);
                        })
                    )
                );
            }),
    };
};
