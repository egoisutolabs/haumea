// The `Attach` judgement of an Eval: the batch goes to an existing Ticket as follow-ups or as context, and an ended
// Ticket reopens under its Mandate, unless the attach is refused.
import { Effect } from "effect";
import { isOpen } from "../../models/ticket.ts";
import * as Ownership from "../../ownership.ts";
import { attachRefusal } from "../../policy/judge.ts";
import type { Assessed } from "../../models/decision.ts";
import type { Batch } from "./gate.ts";
import { batchIds, triggerInput, type EnginePart } from "../part.ts";
import type { Tickets } from "../tickets.ts";

export const evalAttachPart = (part: EnginePart, tickets: Tickets) => {
    const { store, channels, now, decide } = part;

    /**
     * Route a batch to an existing Ticket, whose agent then decides the messages as follow-ups. A Ticket never gets
     * back a message that it handed back; an ended Ticket reopens under its Mandate (`attachRefusal`). An inferred
     * batch reaches an open Ticket with an explicit Mandate only as context.
     */
    const attachTo = (
        eval_: Batch,
        ticketId: string,
        reason: string,
        assessed: Assessed
    ) =>
        Effect.gen(function* () {
            const { thread, policy, batch, primary } = eval_;
            const trigger = primary.trigger;
            const target = yield* store.ticket(ticketId);

            const dispositions = yield* Effect.forEach(batch, (entry) =>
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
                primary,
                {
                    handedBack: dispositions.some(
                        (entry) => !Ownership.mayTake(entry, ticketId)
                    ),
                    listening,
                },
                policy
            );

            if (why !== undefined || target === undefined)
                return yield* decide(trigger, thread, policy, {
                    kind: "ignore",
                    reason: `attach refused: ${why ?? "no such Ticket"} (${ticketId})`,
                    assessed,
                    ...batchIds(batch),
                }).pipe(Effect.as("ignored" as const));

            const at = yield* now;

            // What nobody asked for does not steer work that a person asked for: an inferred batch informs an
            // open Ticket with an explicit Mandate. The Ticket follows the Thread for context and owns nothing.
            const informs =
                isOpen(target) &&
                primary.strength === "inferred" &&
                target.mandate.strength === "explicit";

            // An attach makes the Ticket take part in the Thread, so it stops following it only for context.
            // An ended Ticket that it reopens takes part again in the Thread it opened on too.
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

            if (!informs)
                yield* Effect.forEach(
                    batch,
                    (entry) => tickets.own(entry.id, [ticketId]),
                    { discard: true }
                );

            const [first, ...rest] = batch.map((entry) =>
                triggerInput(entry, at, informs)
            );

            let latest = joined;

            if (first !== undefined)
                latest = isOpen(joined)
                    ? yield* tickets.addInput(joined, first)
                    : yield* tickets.resume(joined, first);

            for (const input of rest)
                latest = yield* tickets.addInput(latest, input);

            yield* decide(trigger, thread, policy, {
                kind: "attach",
                reason,
                ticketId,
                ...batchIds(batch),
            });

            return "attached" as const;
        });

    return { attachTo };
};
