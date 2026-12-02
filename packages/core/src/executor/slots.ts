// Worker slots: how many agent runs work at once. A run holds one slot while it works, and gives it up while it only
// waits for a person, so approval cards that nobody answers cannot stop every other Ticket.
import { Effect, Semaphore } from "effect";

/** Who may hold a slot: one run at a time marks here whether it holds one. */
export interface SlotHolder {
    slot: boolean;
    /** How many of its calls wait outside the slot now (a script can make several calls at once). */
    waits: number;
}

/** The worker slots of one agent runtime. */
export interface WorkerSlots {
    /** Run `work` with one slot. The slot is free again when the work ends, however it ends. */
    readonly during: <A, E, R>(
        holder: SlotHolder,
        work: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E, R>;
    /**
     * Inside `during`: give the slot up for the time of `wait`, and take one again after it. A wait that fails or
     * is interrupted takes none: the run is ending.
     */
    readonly outside: <A, E, R>(
        holder: SlotHolder,
        wait: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E, R>;
}

/** Make `count` worker slots. */
export const workerSlots = (count: number): Effect.Effect<WorkerSlots> =>
    Effect.map(Semaphore.make(count), (permits): WorkerSlots => {
        // One lock for each run: two of its calls that come back at one time take one slot between them.
        const locks = new WeakMap<SlotHolder, Semaphore.Semaphore>();

        const lockOf = (holder: SlotHolder) => {
            const lock = locks.get(holder) ?? Semaphore.makeUnsafe(1);

            locks.set(holder, lock);

            return lock;
        };

        const take = (holder: SlotHolder) =>
            Semaphore.take(permits, 1).pipe(
                Effect.andThen(
                    Effect.sync(() => {
                        holder.slot = true;
                    })
                )
            );

        // The mark and the permit change together, so a slot is never freed two times or kept for ever.
        const free = (holder: SlotHolder) =>
            Effect.suspend(() => {
                if (!holder.slot) return Effect.void;

                holder.slot = false;

                return Effect.asVoid(Semaphore.release(permits, 1));
            });

        return {
            during: (holder, work) =>
                Effect.uninterruptibleMask((restore) =>
                    restore(take(holder)).pipe(
                        Effect.andThen(restore(work)),
                        Effect.ensuring(free(holder))
                    )
                ),
            // The first call that waits frees the slot. Each call that comes back works again, so it goes on only
            // with a slot: the first one back takes it, also while another call of the run still waits. A run
            // never works without a slot, so `maxWorkers` holds at every moment.
            outside: (holder, wait) =>
                Effect.uninterruptibleMask((restore) =>
                    Effect.suspend(() => {
                        holder.waits += 1;

                        return holder.waits === 1 ? free(holder) : Effect.void;
                    }).pipe(
                        Effect.andThen(restore(wait)),
                        Effect.ensuring(
                            Effect.sync(() => {
                                holder.waits -= 1;
                            })
                        ),
                        Effect.tap(() =>
                            Semaphore.withPermit(
                                lockOf(holder),
                                Effect.suspend(() =>
                                    holder.slot
                                        ? Effect.void
                                        : restore(take(holder))
                                )
                            )
                        )
                    )
                ),
        };
    });
