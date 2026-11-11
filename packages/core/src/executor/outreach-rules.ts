// The host's rules of an outreach: how the message is framed for the people who get it, and how often a Ticket and
// a destination may be written to. The agent writes the words; these rules are not its to change.
import { Clock, Duration, Effect } from "effect";
import type { Journal } from "../agent/journal.ts";
import {
    outreachToolName,
    type Destination,
} from "../core/models/destination.ts";
import type { Ticket } from "../core/models/ticket.ts";
import { label } from "../core/quote.ts";

/** How many messages one Ticket may send to destinations in all. */
export const OUTREACH_PER_TICKET = 3;

/** How long a Ticket waits before it writes to the same destination again. */
export const OUTREACH_AGAIN_AFTER = Duration.hours(1);

/** How many messages one destination gets in an hour, from all Tickets: an alert storm must not flood a channel. */
export const OUTREACH_PER_DESTINATION_HOUR = 6;

/** The most characters of one outreach message. */
export const OUTREACH_CHARS = 2_000;

/** Who the Ticket works for, as the people at the destination read it. */
const onBehalfOf = (ticket: Ticket): string => {
    const { actor, strength } = ticket.mandate;

    return strength === "explicit" && actor.human
        ? `Asked by ${label(actor.name ?? actor.id)}.`
        : `No person asked for this work: it started from an event of ${label(actor.source)}.`;
};

/** The message as the destination gets it: the host says who writes and why; the agent's words follow. */
export const outreachMessage = (ticket: Ticket, text: string): string =>
    `**haumea** asks for help with: *${label(ticket.title)}*\n\n${text.trim()}\n\n_${onBehalfOf(ticket)} Ticket ${ticket.id}._`;

/** Why the host does not let this outreach go now, or `undefined` when its limits allow it. */
export const limitProblem = (
    journal: Journal["Service"],
    ticket: Ticket,
    destination: Destination,
    /** Every destination of the config: the Ticket's total counts the messages to all of them. */
    destinations: ReadonlyArray<Destination>
) =>
    Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const hour = Duration.toMillis(Duration.hours(1));

        const sentTo = (entry: Destination) =>
            journal.callsOfTool(outreachToolName(entry.id), 0);

        const sent = yield* sentTo(destination);
        const own = sent.filter((call) => call.ticketId === ticket.id);

        const others = yield* Effect.forEach(
            destinations.filter((entry) => entry.id !== destination.id),
            sentTo
        );

        const inAll =
            own.length +
            others.flat().filter((call) => call.ticketId === ticket.id).length;

        if (inAll >= OUTREACH_PER_TICKET)
            return `this Ticket already wrote to destinations ${OUTREACH_PER_TICKET} times, the most it may. Report what you need to the people of this conversation instead`;

        const last = own.at(-1)?.at ?? 0;

        if (
            own.length > 0 &&
            now - last < Duration.toMillis(OUTREACH_AGAIN_AFTER)
        )
            return `this Ticket wrote to ${destination.id} less than an hour ago. Wait for an answer`;

        const recent = sent.filter((call) => (call.at ?? 0) >= now - hour);

        return recent.length >= OUTREACH_PER_DESTINATION_HOUR
            ? `${destination.id} got ${OUTREACH_PER_DESTINATION_HOUR} messages from haumea in the last hour, the most it may get. Say so in your Report`
            : undefined;
    });
