// Who owns a message (dsh `own`, `handBack`, `letGo`): a Ticket owns the messages that reach it until it hands them
// back or ends, and a message that no Ticket owns goes to a fresh Eval in the same transaction.
import { Effect } from "effect";
import type { Ticket, TicketInput } from "../models/ticket.ts";
import * as Ownership from "../ownership/disposition.ts";
import { isOrigin, settles } from "../ownership/rules.ts";
import type { After, EnginePart } from "./part.ts";

/** Why an ending Ticket gave a message back to Eval. */
const UNREAD_REASON = "The Ticket ended before it read this message.";

export const ownershipPart = (part: EnginePart) => {
    const { store, executor, queueForEval } = part;

    /** A person's message that reaches Tickets belongs to them: they own it until they hand it back. */
    const own = (triggerId: string, owners: ReadonlyArray<string>) =>
        Effect.gen(function* () {
            yield* store.saveDisposition(
                Ownership.own(
                    yield* store.disposition(triggerId),
                    triggerId,
                    owners
                )
            );
        });

    /**
     * A Ticket gives back a message it owns, one time, with its reason (dsh `handBack`); the message goes to a fresh
     * Eval, in the same transaction, when no Ticket owns it and no stop settled it. The message that opened the
     * Ticket stays. Answers whether the message went to Eval.
     */
    const release = (
        ticketId: string,
        triggerId: string,
        reason: string,
        after: After
    ) =>
        Effect.gen(function* () {
            const ticket = yield* store.ticket(ticketId);

            if (ticket !== undefined && isOrigin(ticket, triggerId))
                return false;

            const trigger = yield* store.trigger(triggerId);

            const decision =
                trigger === undefined
                    ? undefined
                    : (yield* store.decisions(trigger.threads[0])).find(
                          (entry) => entry.triggerId === triggerId
                      );

            const released = Ownership.release(
                yield* store.disposition(triggerId),
                ticketId,
                reason,
                settles(decision)
            );

            if (released === undefined) return false;

            yield* store.saveDisposition(released.disposition);

            if (!released.toEval || trigger === undefined) return false;

            yield* queueForEval(trigger, after);

            return true;
        });

    /**
     * An ending Ticket lets go of the messages its agent never got or never read (dsh `letGo`): each one goes back
     * by the rule of `release`. The message that opened the Ticket stays, and is resolved by its outcome. Context
     * messages are dropped. Answers the ids it let go, which the Ticket does not resolve.
     */
    const letGo = (ticket: Ticket, after: After) =>
        Effect.gen(function* () {
            const unread = new Set(yield* executor.unread(ticket.id));
            const undelivered = new Set(ticket.undelivered ?? []);
            const released = new Set<string>();

            for (const input of ownedInputs(ticket)) {
                if (!undelivered.has(input.id) && !unread.has(input.id))
                    continue;

                if (isOrigin(ticket, input.id)) continue;

                yield* release(ticket.id, input.id, UNREAD_REASON, after);
                released.add(input.id);
            }

            return released;
        });

    /** Record that an ended Ticket resolved the messages it owned and read. */
    const resolve = (
        ticket: Ticket,
        outcome: string,
        released: ReadonlySet<string>,
        at: string
    ) =>
        Effect.forEach(
            ownedInputs(ticket).filter((input) => !released.has(input.id)),
            (input) =>
                Effect.gen(function* () {
                    const resolved = Ownership.resolve(
                        yield* store.disposition(input.id),
                        ticket.id,
                        outcome,
                        at
                    );

                    if (resolved !== undefined)
                        yield* store.saveDisposition(resolved);
                }),
            { discard: true }
        );

    return { own, release, letGo, resolve };
};

export type TicketOwnership = ReturnType<typeof ownershipPart>;

/** The messages a Ticket owns: its Trigger Inputs, not the context ones. */
const ownedInputs = (ticket: Ticket): ReadonlyArray<TicketInput> =>
    (ticket.inputs ?? []).filter(
        (input) => input.kind === "trigger" && input.context !== true
    );
