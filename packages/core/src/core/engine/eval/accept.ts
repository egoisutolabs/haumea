// The `Open` judgement of an Eval: acceptance creates the Ticket with its first Assignment, its launch, its
// membership, its Decision and its held acknowledgement, in the caller's transaction.
import { Effect } from "effect";
import { bind, ownedByOther, threadClosed } from "../../lifecycle/follows.ts";
import { Step } from "../../lifecycle/step.ts";
import * as Lifecycle from "../../lifecycle/ticket.ts";
import * as Membership from "../../membership.ts";
import type { Assessed } from "../../models/decision.ts";
import type { Mandate } from "../../models/mandate.ts";
import type { Trigger } from "../../models/trigger.ts";
import { openStanding, standingsOf } from "../../policy/judge.ts";
import type { Batch } from "./gate.ts";
import { batchIds, triggerInput, type EnginePart } from "../part.ts";
import type { Replies } from "../replies.ts";
import type { Tickets } from "../tickets.ts";
import { workTitle } from "./title.ts";

/** The conversations of the requests, the primary's first, each one time: the Ticket answers in all of them. */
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
     *
     * Each Trigger of the batch is to the Ticket what its own gate result makes it (`openStanding`): a request
     * that the Ticket owns, context that it does not, or nothing, with an `ignore` Decision of its own that keeps
     * what the assessor said (`assessed`). The Ticket answers and takes part where its requests are.
     */
    const accept = (
        eval_: Batch,
        opening: {
            readonly mandate: Mandate;
            readonly title: string;
            readonly acknowledgement: string;
            readonly reason: string;
        },
        assessed: Assessed
    ) =>
        Effect.gen(function* () {
            const { thread, policy } = eval_;
            const trigger = eval_.primary.trigger;
            const id = `k-${trigger.id}`;

            if ((yield* store.ticket(id)) !== undefined)
                return "accepted" as const;

            const at = yield* now;

            const { taken, refused } = standingsOf(eval_.admitted, (entry) =>
                openStanding(entry, opening.mandate)
            );

            const requests = taken.flatMap(({ entry, context }) =>
                context ? [] : [entry.trigger]
            );

            // The Executor gets every message of the batch that may reach the work, not only the primary one.
            const step = Lifecycle.open(
                {
                    id,
                    title: workTitle(opening.title, trigger.text),
                    mandate: opening.mandate,
                    originTriggerId: trigger.id,
                    thread: thread.key,
                    channels: distinctChannels(trigger, requests),
                    inputs: taken.map(({ entry, context }) =>
                        triggerInput(entry.trigger, at, context)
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
                ...batchIds(taken.map(({ entry }) => entry.trigger)),
            });

            // A Trigger that may open no work is no part of this one: its Decision is the refusal it has alone.
            for (const { entry, ...why } of refused)
                yield* decide(entry.trigger, thread, policy, {
                    kind: "ignore",
                    ...why,
                    wouldAccept: false,
                    assessed,
                });

            yield* replies.hold(id, opening.acknowledgement);

            // The requests that opened the Ticket belong to it, as follow-ups do (invariant 1).
            yield* Effect.forEach(
                requests,
                (entry) => tickets.own(entry.id, [id]),
                {
                    discard: true,
                }
            );
            // The launch is queued last, after the Decision and the held acknowledgement.
            yield* apply(step);

            // The Ticket takes part in every Thread of every request it was accepted for (dsh), not only in the
            // Thread of its Eval: a follow-up on any of them is a follow-up of this work.
            let opened = step.ticket;

            for (const key of new Set(
                requests.flatMap((entry) => entry.threads)
            )) {
                if (key === thread.key) continue;

                const joined = Membership.join(opened, yield* threadOf(key));

                yield* saveMembership(joined);
                opened = joined.ticket;
            }

            // The other Threads of what it only reads as context are followed for context.
            for (const { entry, context } of taken)
                if (context)
                    for (const key of entry.trigger.threads)
                        opened = yield* tickets.followThread(opened, key);

            // The Ticket owns the Thread its Source says it opened on, such as a pull request (dsh `prepareTicket`).
            const own = bindings.ownThread(trigger);

            if (own === undefined) return "accepted" as const;

            const { closed } = yield* threadOf(own);

            // The Thread closed before this message came, and its Source did not say that it opened again
            // (which removes the close): it has no end left to wait for. A Ticket that owned it would stay
            // open for ever, such as one opened by a question on an incident that is resolved. It ends with
            // its own work, as a Ticket of a Source that binds nothing does.
            if (closed !== undefined && closed.at < trigger.at)
                return "accepted" as const;

            // Another open Ticket may own that Thread already: then this one follows it, and does not own it.
            const sole = !ownedByOther(yield* store.openTickets, id, own);
            const bound = yield* apply(bind(opened, own, sole));

            // The Thread closed while this Eval ran, after the message that opens the Ticket: the Ticket takes the
            // close now, and ends with it once its work reports `ready`.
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
