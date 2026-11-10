// Replies (dsh `Replies`): what the Engine says in a conversation, through the Outbox port. A message goes out in
// the caller's transaction and is sent after the commit. The held acknowledgement of a new Ticket lives here.
import { Clock, Duration, Effect, Option } from "effect";
import { isOpen, type Ticket } from "../models/ticket.ts";
import type { Trigger } from "../models/trigger.ts";
import type { OutboundMessage } from "../ports.ts";
import type { EnginePart } from "./part.ts";
import { cancelTimer, decodeTimer, setTimer, TicketTimers } from "./timers.ts";

/**
 * How long an acknowledgement waits. A Ticket that answers or asks in this time needs no acknowledgement:
 * its first message is the only one the person reads.
 */
export const ACKNOWLEDGE_DELAY = Duration.seconds(15);

/** The Report states that post a message. After one of them, an acknowledgement is noise. */
export const SPOKEN: ReadonlySet<string> = new Set([
    "ready",
    "blocked",
    "failed",
]);

export const repliesPart = (part: EnginePart) => {
    const { outbox, timers, store, command } = part;

    /** A reply about a Trigger, in each of its conversations. */
    const replyTo = (trigger: Trigger, text: string) =>
        Effect.forEach(
            trigger.channels,
            (channel, index) =>
                outbox.send({
                    id: `${trigger.id}:reply:${index}`,
                    channel,
                    text,
                    purpose: "result",
                }),
            { discard: true }
        );

    /** A Ticket speaks in each of its conversations. `key` makes the message id, so a repeat sends nothing. */
    const speak = (
        ticket: Ticket,
        purpose: OutboundMessage["purpose"],
        text: string,
        key: string
    ) =>
        Effect.forEach(
            ticket.channels,
            (channel, index) =>
                outbox.send({
                    id: `${ticket.id}:${key}:${index}`,
                    channel,
                    text,
                    purpose,
                    ticketId: ticket.id,
                }),
            { discard: true }
        );

    /** Hold a new Ticket's acknowledgement: it is posted after `ACKNOWLEDGE_DELAY` unless the Ticket spoke first. */
    const hold = (ticketId: string, text: string) =>
        Effect.gen(function* () {
            if (text === "") return;

            yield* setTimer(
                timers,
                TicketTimers.acknowledge,
                [ticketId],
                { ticketId, text },
                (yield* Clock.currentTimeMillis) +
                    Duration.toMillis(ACKNOWLEDGE_DELAY)
            );
        });

    /** The Ticket spoke: its held acknowledgement is not needed. */
    const spoke = (ticketId: string) =>
        cancelTimer(timers, TicketTimers.acknowledge, [ticketId]);

    /** The `acknowledge` timer fired: post the held acknowledgement, unless the Ticket spoke already. */
    const acknowledgeDue = (payload: string) =>
        command(() =>
            Effect.gen(function* () {
                const held = decodeTimer(TicketTimers.acknowledge, payload);

                if (Option.isNone(held)) return;

                const ticket = yield* store.ticket(held.value.ticketId);

                if (ticket === undefined || !isOpen(ticket)) return;

                if (ticket.reports.some((entry) => SPOKEN.has(entry.state)))
                    return;

                yield* speak(ticket, "acknowledgement", held.value.text, "ack");
            })
        );

    return { replyTo, speak, hold, spoke, acknowledgeDue };
};

export type Replies = ReturnType<typeof repliesPart>;
