// Tickets (dsh `Tickets`): the Ticket aggregate at work. Inputs, membership, the end and what it lets go, the waits
// and watches. The other parts call it for every change of a Ticket.
// The part is put together here from the modules that own each of those (`ticket-*.ts`).
import type { EnginePart } from "./part.ts";
import type { Replies } from "./replies.ts";
import { ticketCommandsPart } from "./ticket-commands.ts";
import { ownershipPart } from "./ticket-ownership.ts";
import { ticketWaitsPart } from "./ticket-waits.ts";
import { ticketWatchesPart } from "./ticket-watches.ts";
import { ticketWorkPart } from "./ticket-work.ts";

export type { TicketEnd } from "./ticket-work.ts";

export const ticketsPart = (part: EnginePart, replies: Replies) => {
    const ownership = ownershipPart(part);
    const work = ticketWorkPart(part, ownership);

    return {
        own: ownership.own,
        release: ownership.release,
        ...work,
        ...ticketWaitsPart(part, work, replies),
        ...ticketCommandsPart(part, ownership, work),
        ...ticketWatchesPart(part),
    };
};

export type Tickets = ReturnType<typeof ticketsPart>;
