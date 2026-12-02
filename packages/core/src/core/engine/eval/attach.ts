// The `Attach` judgement of an Eval: each Trigger of the batch goes to an existing Ticket as a follow-up or as
// context, or not at all, by its own gate result; an ended Ticket reopens under its Mandate, unless the attach is
// refused.
import { Effect } from "effect";
import { isOpen } from "../../models/ticket.ts";
import * as Ownership from "../../ownership.ts";
import { primaryOf } from "../../batch.ts";
import {
    attachRefusal,
    attachStanding,
    standingsOf,
} from "../../policy/judge.ts";
import type { Assessed } from "../../models/decision.ts";
import type { Batch } from "./gate.ts";
import { batchIds, triggerInput, type EnginePart } from "../part.ts";
import type { Tickets } from "../tickets.ts";

export const evalAttachPart = (part: EnginePart, tickets: Tickets) => {
    const { store, channels, now, decide } = part;

    /**
     * Route a batch to an existing Ticket, whose agent then decides the messages as follow-ups. A Ticket never gets
     * back a message that it handed back; an ended Ticket reopens under its Mandate (`attachRefusal`).
     *
     * Each Trigger of the batch is to the target what its own gate result makes it (`attachStanding`): a request
     * that the Ticket owns, context that it does not (what nobody asked for, beside work a person asked for), or
     * nothing, with an `ignore` Decision of its own.
     */
    const attachTo = (
        eval_: Batch,
        ticketId: string,
        reason: string,
        assessed: Assessed
    ) =>
        Effect.gen(function* () {
            const { thread, policy, batch, primary } = eval_;
            const target = yield* store.ticket(ticketId);

            const refusal = (why: string) =>
                `attach refused: ${why} (${ticketId})`;

            const { taken, refused } =
                target === undefined
                    ? { taken: [], refused: [] }
                    : standingsOf(eval_.admitted, (entry) =>
                          attachStanding(entry, primary, target)
                      );

            for (const { entry, reason: why } of refused)
                yield* decide(entry.trigger, thread, policy, {
                    kind: "ignore",
                    reason: refusal(why),
                    assessed,
                });

            // The Trigger that gives the attach its strength: the primary, unless it is nothing to the target.
            const lead = primaryOf(taken.map(({ entry }) => entry));
            const routed = taken.map(({ entry }) => entry.trigger);

            if (target !== undefined && lead === undefined)
                return "ignored" as const;

            const dispositions = yield* Effect.forEach(routed, (entry) =>
                store.disposition(entry.id)
            );

            // The Source's listening is read only for an ended target, which an attach would reopen.
            const listening =
                target === undefined || isOpen(target)
                    ? true
                    : yield* channels.listening(
                          target.mandate.basis.source,
                          target.mandate.basis.row
                      );

            const why = attachRefusal(
                target,
                lead ?? primary,
                {
                    handedBack: dispositions.some(
                        (entry) => !Ownership.mayTake(entry, ticketId)
                    ),
                    listening,
                },
                policy
            );

            if (why !== undefined || target === undefined || lead === undefined)
                return yield* decide(
                    (lead ?? primary).trigger,
                    thread,
                    policy,
                    {
                        kind: "ignore",
                        reason: refusal(why ?? "no such Ticket"),
                        assessed,
                        ...batchIds(target === undefined ? batch : routed),
                    }
                ).pipe(Effect.as("ignored" as const));

            const at = yield* now;

            // A Ticket that gets a request takes part in the Thread, so it stops following it only for context;
            // an ended Ticket that the attach reopens takes part again in the Thread it opened on too. A Ticket
            // that the batch only informs follows the Thread for context and owns nothing.
            const informs = taken.every(({ context }) => context);

            const joined = informs
                ? yield* tickets.followThread(target, thread.key)
                : yield* tickets.join(
                      target,
                      isOpen(target)
                          ? [thread.key]
                          : Array.from(
                                new Set([
                                    ...target.threads.slice(0, 1),
                                    thread.key,
                                ])
                            )
                  );

            yield* Effect.forEach(
                taken,
                ({ entry, context }) =>
                    context
                        ? Effect.void
                        : tickets.own(entry.trigger.id, [ticketId]),
                { discard: true }
            );

            const inputs = taken.map(({ entry, context }) =>
                triggerInput(entry.trigger, at, context)
            );

            let latest = joined;

            // An ended Ticket reopens with the request that reopens it; the rest follow in the order they came.
            if (!isOpen(joined)) {
                const opener =
                    inputs.find((input) => input.context !== true) ?? inputs[0];

                if (opener !== undefined)
                    latest = yield* tickets.resume(joined, opener);

                for (const input of inputs)
                    if (input !== opener)
                        latest = yield* tickets.addInput(latest, input);
            } else
                for (const input of inputs)
                    latest = yield* tickets.addInput(latest, input);

            yield* decide(lead.trigger, thread, policy, {
                kind: "attach",
                reason,
                ticketId,
                ...batchIds(routed),
            });

            return "attached" as const;
        });

    return { attachTo };
};
