// What a `ready` result keeps open: the line that tells the person why the Ticket does not end with it.
import { followsDone } from "../lifecycle/follows.ts";
import type { Ticket } from "../models/ticket.ts";

/** What a `ready` result keeps open, and the line that tells the person: verify, then the Threads it follows, then watches. */
export const kept = (ticket: Ticket) => {
    const verify = ticket.reports.at(-1)?.verify;
    const watches = ticket.watches ?? [];

    const open = (ticket.follows ?? []).filter(
        (follow) => follow.closed === undefined
    );

    if (verify !== undefined)
        return `I wait up to ${verify.minutes} minutes for ${verify.thread} to confirm it.`;

    if (open.length > 0 && followsDone(ticket) === undefined)
        return `The work ends when ${open.map((follow) => follow.thread).join(", ")} ${open.length === 1 ? "closes" : "close"}.`;

    if (watches.length > 0)
        return `I keep watching: ${watches.map((entry) => `${entry.note} (until ${entry.deadline})`).join("; ")}. The result comes to me.`;

    return undefined;
};
