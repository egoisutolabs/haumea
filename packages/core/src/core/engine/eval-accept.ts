// The `Open` judgement of an Eval: acceptance creates the Ticket with its first Assignment, its launch, its
// membership, its Decision and its held acknowledgement, in the caller's transaction.
import { Effect } from "effect";
import { bind, ownedByOther, threadClosed } from "../lifecycle/follows.ts";
import { Step } from "../lifecycle/step.ts";
import * as Lifecycle from "../lifecycle/ticket.ts";
import * as Membership from "../membership.ts";
import type { Mandate } from "../models/mandate.ts";
import type { Trigger } from "../models/trigger.ts";
import type { Batch } from "./eval-gate.ts";
import { batchIds, triggerInput, type EnginePart } from "./part.ts";
import type { Replies } from "./replies.ts";
import type { Tickets } from "./tickets.ts";

/** The conversations of the batch's messages, the primary's first, each one time: the Ticket answers in all of them. */
const distinctChannels = (
    primary: Trigger,
    batch: ReadonlyArray<Trigger>
): Trigger["channels"] => {
    const seen = new Set<string>();

    return [primary, ...batch]
        .flatMap((entry) => entry.channels)
        .filter((channel) => {
            const key = `${channel.source}\n${channel.address}`;

            if (seen.has(key)) return false;

            seen.add(key);

            return true;
        });
};

export const evalAcceptPart = (
    part: EnginePart,
    tickets: Tickets,
    replies: Replies
) => {
    const { store, bindings, now, apply, threadOf, saveMembership, decide } =
        part;

    /**
     * Acceptance is one transaction: the Ticket with its first Assignment and Inputs, the launch effect, its
     * membership, the Decision and the held acknowledgement (dsh: accepting creates the Ticket, its Mandate, its
     * initial Assignment and its pending launch). The caller settles the batch in the same transaction.
     */
    const accept = (
        eval_: Batch,
        opening: {
            readonly mandate: Mandate;
            readonly title: string;
            readonly acknowledgement: string;
            readonly reason: string;
        }
    ) =>
        Effect.gen(function* () {
            const { thread, policy, batch } = eval_;
            const trigger = eval_.primary.trigger;
            const id = `k-${trigger.id}`;

            if ((yield* store.ticket(id)) !== undefined)
                return "accepted" as const;

            const at = yield* now;

            // The Executor gets every message of the batch, not only the primary one.
            const step = Lifecycle.open(
                {
                    id,
                    title: opening.title,
                    mandate: opening.mandate,
                    originTriggerId: trigger.id,
                    thread: thread.key,
                    channels: distinctChannels(trigger, batch),
                    inputs: batch.map((entry) =>
                        triggerInput(entry, at, false)
                    ),
                },
                at
            );

            if (!Step.$is("Next")(step)) return "accepted" as const;

            yield* saveMembership(
                Membership.join(step.ticket, yield* threadOf(thread.key))
            );
            yield* decide(trigger, thread, policy, {
                kind: "accept",
                reason: opening.reason,
                ticketId: id,
                ...batchIds(batch),
            });
            yield* replies.hold(id, opening.acknowledgement);

            // The messages that opened the Ticket belong to it, as follow-ups do (invariant 1).
            yield* Effect.forEach(
                batch,
                (entry) => tickets.own(entry.id, [id]),
                {
                    discard: true,
                }
            );
            // The launch is queued last, after the Decision and the held acknowledgement.
            yield* apply(step);

            // The Ticket takes part in every Thread of every message it was accepted for (dsh), not only in the
            // Thread of its Eval: a follow-up on any of them is a follow-up of this work.
            let opened = step.ticket;

            for (const key of new Set(
                batch.flatMap((entry) => entry.threads)
            )) {
                if (key === thread.key) continue;

                const joined = Membership.join(opened, yield* threadOf(key));

                yield* saveMembership(joined);
                opened = joined.ticket;
            }

            // The Ticket owns the Thread its Source says it opened on, such as a pull request (dsh `prepareTicket`).
            const own = bindings.ownThread(trigger);

            if (own === undefined) return "accepted" as const;

            // Another open Ticket may own that Thread already: then this one follows it, and does not own it.
            const sole = !ownedByOther(yield* store.openTickets, id, own);
            const bound = yield* apply(bind(opened, own, sole));
            const { closed } = yield* threadOf(own);

            // The Thread closed while this Eval ran, after the message that opens the Ticket: the Ticket takes the
            // close now, and ends with it once its work reports `ready`. An older close is of an earlier life of
            // the Thread, such as a pull request that was opened again.
            if (
                bound !== undefined &&
                closed !== undefined &&
                closed.at >= trigger.at
            )
                yield* apply(
                    threadClosed(bound, own, closed.outcome, closed.at)
                );

            return "accepted" as const;
        });

    return { accept };
};
