// An in-memory Store for tests and local runs. It serializes transactions but does not roll them back.
// A little over 150 lines: one adapter of the Store port, one operation each; cutting it would hide the whole.
import { Context, Effect, Layer, Ref, Semaphore } from "effect";
import type { Decision } from "../core/models/decision.ts";
import type { Disposition } from "../core/models/disposition.ts";
import type { Thread } from "../core/models/thread.ts";
import { isOpen, type Ticket } from "../core/models/ticket.ts";
import type { Trigger } from "../core/models/trigger.ts";
import { isActive } from "../core/batch.ts";
import { Store } from "../core/ports.ts";

interface State {
    readonly triggers: ReadonlyMap<string, Trigger>;
    readonly threads: ReadonlyMap<string, Thread>;
    readonly tickets: ReadonlyMap<string, Ticket>;
    readonly decisions: ReadonlyMap<string, Decision>;
    readonly dispositions: ReadonlyMap<string, Disposition>;
}

const empty: State = {
    triggers: new Map(),
    threads: new Map(),
    tickets: new Map(),
    decisions: new Map(),
    dispositions: new Map(),
};

const put = <A>(
    map: ReadonlyMap<string, A>,
    key: string,
    value: A
): ReadonlyMap<string, A> => new Map(map).set(key, value);

/** Set inside a memory transaction, so a nested `transact` joins it, as a SQLite savepoint does. */
const InTransaction = Context.Reference<boolean>("haumea/MemoryInTransaction", {
    defaultValue: () => false,
});

/** A Store that keeps its state in memory. */
export const MemoryStore = Layer.effect(
    Store,
    Effect.gen(function* () {
        const state = yield* Ref.make(empty);
        const lock = yield* Semaphore.make(1);
        const read = Ref.get(state);

        return {
            transact: (work) =>
                Effect.gen(function* () {
                    if (yield* InTransaction) return yield* work;

                    return yield* Semaphore.withPermit(
                        lock,
                        work.pipe(Effect.provideService(InTransaction, true))
                    );
                }),
            trigger: (id) => Effect.map(read, (s) => s.triggers.get(id)),
            saveTrigger: (trigger) =>
                Ref.update(state, (s) => ({
                    ...s,
                    triggers: put(s.triggers, trigger.id, trigger),
                })),
            claimTrigger: (trigger) =>
                Ref.modify(state, (s) =>
                    s.triggers.has(trigger.id)
                        ? [false, s]
                        : [
                              true,
                              {
                                  ...s,
                                  triggers: put(
                                      s.triggers,
                                      trigger.id,
                                      trigger
                                  ),
                              },
                          ]
                ),
            thread: (key) => Effect.map(read, (s) => s.threads.get(key)),
            saveThread: (thread) =>
                Ref.update(state, (s) => ({
                    ...s,
                    threads: put(s.threads, thread.key, thread),
                })),
            threadKeys: (source) =>
                Effect.map(read, (s) =>
                    Array.from(s.threads.keys()).filter((key) =>
                        key.startsWith(`${source}:`)
                    )
                ),
            activeThreads: Effect.map(read, (s) =>
                Array.from(s.threads.values()).filter(isActive)
            ),
            ticket: (id) => Effect.map(read, (s) => s.tickets.get(id)),
            saveTicket: (ticket) =>
                Ref.update(state, (s) => ({
                    ...s,
                    tickets: put(s.tickets, ticket.id, ticket),
                })),
            tickets: Effect.map(read, (s) => Array.from(s.tickets.values())),
            openTickets: Effect.map(read, (s) =>
                Array.from(s.tickets.values()).filter(isOpen)
            ),
            recentEnded: (limit) =>
                Effect.map(read, (s) =>
                    Array.from(s.tickets.values())
                        .filter((ticket) => !isOpen(ticket))
                        .slice(-limit)
                ),
            endedUnchecked: Effect.map(read, (s) =>
                Array.from(s.tickets.values()).filter(
                    (ticket) =>
                        !isOpen(ticket) &&
                        (ticket.uncertain ?? []).some(
                            (call) => call.checkedAt === undefined
                        )
                )
            ),
            endedCount: Effect.map(
                read,
                (s) =>
                    Array.from(s.tickets.values()).filter(
                        (ticket) => !isOpen(ticket)
                    ).length
            ),
            recentDecisions: (limit) =>
                Effect.map(read, (s) =>
                    Array.from(s.decisions.values()).slice(-limit)
                ),
            endedBefore: (at) =>
                Effect.map(read, (s) =>
                    Array.from(s.tickets.values()).flatMap((ticket) =>
                        ticket.ended !== undefined && ticket.ended.at < at
                            ? [ticket.id]
                            : []
                    )
                ),
            disposition: (triggerId) =>
                Effect.map(read, (s) => s.dispositions.get(triggerId)),
            saveDisposition: (disposition) =>
                Ref.update(state, (s) => ({
                    ...s,
                    dispositions: put(
                        s.dispositions,
                        disposition.triggerId,
                        disposition
                    ),
                })),
            saveDecision: (decision) =>
                Ref.update(state, (s) => ({
                    ...s,
                    decisions: put(s.decisions, decision.id, decision),
                })),
            decisions: (threadKey) =>
                Effect.map(read, (s) =>
                    Array.from(s.decisions.values()).filter(
                        (decision) => decision.threadKey === threadKey
                    )
                ),
        };
    })
);
