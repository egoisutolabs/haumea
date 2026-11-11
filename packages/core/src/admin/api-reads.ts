// The reads of the operator's dashboard: what haumea does now, and the history of one Ticket or Thread. They change nothing.
import { Clock, Effect } from "effect";
import { Journal } from "../agent/journal.ts";
import { Approvals } from "../core/approvals.ts";
import { EffectQueue } from "../core/effects.ts";
import { HealthBoard } from "../core/health.ts";
import type { Ticket } from "../core/models/ticket.ts";
import { Receipts } from "../core/outbox.ts";
import { policyVersion } from "../core/policy/config.ts";
import { PolicySource, Store } from "../core/ports.ts";
import { Activities } from "../executor/activity.ts";
import { citedSources } from "./sources.ts";
import { effectSummary, messageView, ticketRow } from "./views.ts";

/** How many messages of a history, and Triggers of a Ticket or Thread, one answer holds. */
const HISTORY_SHOWN = 200;

/** Make the reads, on the services they show. */
export const adminReads = Effect.gen(function* () {
    const store = yield* Store;
    const journal = yield* Journal;
    const approvals = yield* Approvals;
    const effects = yield* EffectQueue;
    const receipts = yield* Receipts;
    const board = yield* HealthBoard;
    const policies = yield* PolicySource;
    const activities = yield* Activities;

    // The rows of some Tickets. No view reads every Ticket: the open ones, or the newest ended ones.
    const rowsOf = (tickets: Effect.Effect<ReadonlyArray<Ticket>>) =>
        Effect.gen(function* () {
            const pending = yield* approvals.pending;

            return yield* Effect.forEach(yield* tickets, (ticket) =>
                Effect.map(activities.get(ticket.id), (activity) =>
                    ticketRow(ticket, pending, activity)
                )
            );
        });

    const overview = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const open = yield* rowsOf(store.openTickets);
        const policy = yield* policies.current;

        return {
            now,
            policy: {
                mode: policy.mode,
                version: policyVersion(policy),
            },
            health: yield* board.all,
            // Does anything need a person now?
            needsPerson: open.filter((row) => row.waiting.on === "person"),
            approvals: yield* approvals.pending,
            // An ended Ticket keeps its unchecked calls: a stop that cut a write is such a case.
            uncertain: [
                ...open,
                ...(yield* rowsOf(store.endedUnchecked)),
            ].filter((row) => row.uncertain > 0),
            stuckMessages: yield* receipts.stuck,
            effects: effectSummary(yield* effects.listed, now),
            counts: {
                open: open.length,
                person: open.filter((row) => row.waiting.on === "person")
                    .length,
                worker: open.filter((row) => row.waiting.on === "worker")
                    .length,
                event: open.filter((row) => row.waiting.on === "event").length,
                ended: yield* store.endedCount,
            },
        };
    });

    const ticketDetail = (id: string) =>
        Effect.gen(function* () {
            const ticket = yield* store.ticket(id);

            if (ticket === undefined) return { error: `No Ticket ${id}.` };

            const inputs = (ticket.inputs ?? []).slice(-HISTORY_SHOWN);

            const triggers = yield* Effect.forEach(
                inputs.filter((input) => input.kind === "trigger"),
                (input) => store.trigger(input.id)
            );

            const decisions = yield* Effect.forEach(ticket.threads, (key) =>
                store.decisions(key)
            );

            return {
                row: ticketRow(
                    ticket,
                    yield* approvals.pending,
                    yield* activities.get(ticket.id)
                ),
                ticket,
                triggers: triggers.flatMap((trigger) =>
                    trigger === undefined ? [] : [trigger]
                ),
                decisions: decisions.flat(),
                history: (yield* journal.transcript(id))
                    .slice(-HISTORY_SHOWN)
                    .map(messageView),
                unfinishedCalls: yield* journal.unfinished(id),
                sources: yield* citedSources(journal, ticket),
            };
        });

    const thread = (key: string) =>
        Effect.gen(function* () {
            const found = yield* store.thread(key);

            if (found === undefined) return { error: `No Thread ${key}.` };

            const triggers = yield* Effect.forEach(
                found.triggerIds.slice(-HISTORY_SHOWN),
                (id) => store.trigger(id)
            );

            return {
                thread: found,
                triggers: triggers.flatMap((trigger) =>
                    trigger === undefined ? [] : [trigger]
                ),
                decisions: yield* store.decisions(key),
            };
        });

    return { rowsOf, overview, ticketDetail, thread };
});
