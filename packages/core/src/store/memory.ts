// An in-memory Store for tests and local runs. It serializes transactions but does not roll them back. Record writes
// stay together; the Ticket queries select open, ended and uncertain work from the current records, and an index of
// activity times lets a read visit only the requested suffix.
import { Effect, Context, Layer, Ref, Semaphore } from "effect";
import type { Decision } from "../core/models/decision.ts";
import { type Ticket, isOpen } from "../core/models/ticket.ts";
import {
    type ActivityCursor,
    type EndedFilters,
    Store,
} from "../core/ports.ts";
import type { Disposition } from "../core/models/disposition.ts";
import type { Thread } from "../core/models/thread.ts";
import type { Trigger } from "../core/models/trigger.ts";
import { isActive } from "../core/batch.ts";
import {
    compareActivity,
    compareNewestFirst,
    ticketActivityAt,
} from "./activity.ts";

type Entry = { readonly id: string; readonly at: number };

const lower = (
    entries: ReadonlyArray<Entry>,
    cursor: ActivityCursor,
    exclusive = false
) => {
    let left = 0;
    let right = entries.length;

    while (left < right) {
        const middle = Math.floor((left + right) / 2);

        const order =
            cursor.id === undefined
                ? entries[middle]!.at - cursor.at
                : compareActivity(entries[middle]!, {
                      at: cursor.at,
                      id: cursor.id,
                  });

        if (order < 0 || (exclusive && order === 0)) left = middle + 1;
        else right = middle;
    }

    return left;
};

/** Keep one sorted time per record. Writes replace an earlier time for the same id. */
export const indexActivity = (
    entries: ReadonlyArray<Entry>,
    id: string,
    at: number
) => {
    const next = entries.filter((entry) => entry.id !== id);
    const time = Number.isFinite(at) ? at : 0;
    next.splice(lower(next, { at: time, id }), 0, { id, at: time });

    return next;
};

/** Read a bounded page from the index, in time then id order. */
export const activitySince = <A>(
    entries: ReadonlyArray<Entry>,
    records: ReadonlyMap<string, A>,
    cursor: ActivityCursor,
    limit: number,
    through = Number.POSITIVE_INFINITY
): ReadonlyArray<A> => {
    const start = lower(entries, cursor, cursor.id !== undefined);

    const end = Math.min(
        lower(entries, { at: through }, true),
        start + Math.max(0, limit)
    );

    return entries.slice(start, end).flatMap((entry) => {
        const record = records.get(entry.id);

        return record === undefined ? [] : [record];
    });
};

/** The indexed reads shared by one memory Store's state. */
export const memoryActivity = (
    read: Effect.Effect<{
        readonly decisionTimes: ReadonlyArray<Entry>;
        readonly ticketTimes: ReadonlyArray<Entry>;
        readonly decisions: ReadonlyMap<string, Decision>;
        readonly tickets: ReadonlyMap<string, Ticket>;
    }>
) => ({
    decisionsSince: (cursor: ActivityCursor, limit: number, through?: number) =>
        Effect.map(read, (s) =>
            activitySince(s.decisionTimes, s.decisions, cursor, limit, through)
        ),
    ticketsSince: (cursor: ActivityCursor, limit: number, through?: number) =>
        Effect.map(read, (s) =>
            activitySince(s.ticketTimes, s.tickets, cursor, limit, through)
        ),
});

/** Read Tickets without changing their records or the Store's transaction boundary. */
export const memoryTickets = (
    read: Effect.Effect<{ readonly tickets: ReadonlyMap<string, Ticket> }>
) => ({
    ticket: (id: string) => Effect.map(read, (s) => s.tickets.get(id)),
    tickets: Effect.map(read, (s) => Array.from(s.tickets.values())),
    openTickets: Effect.map(read, (s) =>
        Array.from(s.tickets.values()).filter(isOpen)
    ),
    endedPage: (
        before: ActivityCursor | undefined,
        limit: number,
        filters: EndedFilters = {}
    ) =>
        Effect.map(read, (s) =>
            Array.from(s.tickets.values())
                .filter((ticket) => !isOpen(ticket))
                .map((ticket) => ({
                    ticket,
                    at: ticketActivityAt(ticket),
                    id: ticket.id,
                }))
                .filter(
                    (entry) =>
                        (filters.source === undefined ||
                            entry.ticket.mandate.basis.source ===
                                filters.source) &&
                        (filters.actor === undefined ||
                            entry.ticket.mandate.actor.id === filters.actor) &&
                        entry.at >= (filters.since ?? 0) &&
                        entry.at <=
                            (filters.until ?? Number.MAX_SAFE_INTEGER) &&
                        (before === undefined ||
                            (before.id === undefined
                                ? entry.at <= before.at
                                : compareNewestFirst(entry, {
                                      at: before.at,
                                      id: before.id,
                                  }) > 0))
                )
                .sort(compareNewestFirst)
                .slice(0, Math.max(0, limit))
                .map((entry) => entry.ticket)
        ),
    recentEnded: (limit: number) =>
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
            Array.from(s.tickets.values()).filter((ticket) => !isOpen(ticket))
                .length
    ),
    endedBefore: (at: string) =>
        Effect.map(read, (s) =>
            Array.from(s.tickets.values()).flatMap((ticket) =>
                ticket.ended !== undefined && ticket.ended.at < at
                    ? [ticket.id]
                    : []
            )
        ),
});

interface State {
    readonly decisionTimes: ReadonlyArray<{ id: string; at: number }>;
    readonly ticketTimes: ReadonlyArray<{ id: string; at: number }>;
    readonly triggers: ReadonlyMap<string, Trigger>;
    readonly threads: ReadonlyMap<string, Thread>;
    readonly tickets: ReadonlyMap<string, Ticket>;
    readonly decisions: ReadonlyMap<string, Decision>;
    readonly dispositions: ReadonlyMap<string, Disposition>;
}

const empty: State = {
    decisionTimes: [],
    ticketTimes: [],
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
            ...memoryTickets(read),
            ...memoryActivity(read),
            saveTicket: (ticket) =>
                Ref.update(state, (s) => ({
                    ...s,
                    tickets: put(s.tickets, ticket.id, ticket),
                    ticketTimes: indexActivity(
                        s.ticketTimes,
                        ticket.id,
                        ticketActivityAt(ticket)
                    ),
                })),
            recentDecisions: (limit) =>
                Effect.map(read, (s) =>
                    Array.from(s.decisions.values()).slice(-limit)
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
                    decisionTimes: indexActivity(
                        s.decisionTimes,
                        decision.id,
                        Date.parse(decision.at)
                    ),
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
