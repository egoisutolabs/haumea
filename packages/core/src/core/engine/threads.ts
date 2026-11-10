// The Thread writes every part shares: a Thread is read again in the transaction that changes it, a membership step
// saves its Ticket and its Thread together, and a Trigger is queued for an Eval of its primary Thread.
import { Effect } from "effect";
import { enqueued } from "../batch.ts";
import * as Membership from "../membership.ts";
import type { Thread } from "../models/thread.ts";
import type { Trigger } from "../models/trigger.ts";
import type { Store } from "../ports.ts";
import type { After } from "./part.ts";

export const threadWrites = (store: Store["Service"]) => {
    // Every Thread write reads the Thread again in its transaction, so no write loses a queued Trigger.
    const updateThread = (key: string, change: (thread: Thread) => Thread) =>
        store.transact(
            Effect.gen(function* () {
                const next = change(
                    (yield* store.thread(key)) ?? Membership.emptyThread(key)
                );

                yield* store.saveThread(next);

                return next;
            })
        );

    /** The stored Thread, or an empty one. */
    const threadOf = (key: string) =>
        Effect.map(
            store.thread(key),
            (thread) => thread ?? Membership.emptyThread(key)
        );

    /** Save a membership step: the Ticket and the Thread in one transaction, which joins the caller's. */
    const saveMembership = (step: Membership.Membership) =>
        store.transact(
            store
                .saveTicket(step.ticket)
                .pipe(Effect.andThen(store.saveThread(step.thread)))
        );

    /** Queue a Trigger for an Eval of its primary Thread; the Eval runs after the commit. */
    const queueForEval = (trigger: Trigger, after: After) =>
        Effect.gen(function* () {
            const key = trigger.threads[0];

            yield* updateThread(key, (thread) => enqueued(thread, trigger.id));
            after.push(key);
        });

    return { updateThread, threadOf, saveMembership, queueForEval };
};
