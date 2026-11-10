// The `Open` judgement of an Eval: acceptance creates the Ticket with its first Assignment, its launch, its
// membership, its Decision and its held acknowledgement, in the caller's transaction.
import { Effect } from "effect";
import { bind } from "../lifecycle/follows.ts";
import { Step } from "../lifecycle/step.ts";
import * as Lifecycle from "../lifecycle/ticket.ts";
import * as Membership from "../membership.ts";
import type { Mandate } from "../models/mandate.ts";
import type { Batch } from "./eval-gate.ts";
import { batchIds, triggerInput, type EnginePart } from "./part.ts";
import type { Replies } from "./replies.ts";
import type { Tickets } from "./tickets.ts";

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
                    channels: trigger.channels,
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

            // The Ticket owns the Thread its Source says it opened on, such as a pull request (dsh `prepareTicket`).
            const own = bindings.ownThread(trigger);

            if (own !== undefined) yield* apply(bind(step.ticket, own, true));

            return "accepted" as const;
        });

    return { accept };
};
