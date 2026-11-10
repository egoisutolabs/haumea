// The watches of a Ticket (design part B): set one, take a poll's result, cancel one. A watch ends with one Input to
// the Ticket, so its agent wakes; the Ticket's end drops them all (`lifecycle/ticket.ts`).
import type { Watch, WatchSpec } from "../models/watch.ts";
import { isOpen, type Ticket } from "../models/ticket.ts";
import { next, refused, Work, type Step } from "./step.ts";

export { MAX_FAILURES, polled, type Polled } from "./watch-poll.ts";

/** At most this many active watches on one Ticket. */
export const MAX_WATCHES = 3;

/** Seconds between polls, at least. */
export const MIN_EVERY = 30;

/** A watch lasts this many minutes at most. */
export const MAX_MINUTES = 1440;

/** Why the spec cannot be a watch of the Ticket, if it cannot. The tool's tier is the caller's check. */
export const watchProblem = (
    ticket: Ticket,
    spec: WatchSpec
): string | undefined => {
    if (!isOpen(ticket)) return "the Ticket ended";

    if ((ticket.watches ?? []).length >= MAX_WATCHES)
        return `a Ticket has at most ${MAX_WATCHES} active watches`;

    if (!(spec.every >= MIN_EVERY))
        return `every must be at least ${MIN_EVERY} seconds`;

    if (!(spec.minutes > 0 && spec.minutes <= MAX_MINUTES))
        return `minutes must be more than 0 and at most ${MAX_MINUTES}`;

    return undefined;
};

/** Set a watch; its first poll is due one interval from `now` (epoch ms). Check `watchProblem` first. */
export const arm = (ticket: Ticket, spec: WatchSpec, now: number): Step => {
    const count = (ticket.watchCount ?? 0) + 1;

    const base = {
        id: `w${count}`,
        tool: spec.tool,
        args: spec.args,
        every: spec.every,
        deadline: new Date(now + spec.minutes * 60_000).toISOString(),
        note: spec.note,
        polls: 0,
        failures: 0,
        at: new Date(now).toISOString(),
    };

    const watch: Watch =
        spec.until === undefined ? base : { ...base, until: spec.until };

    return next(
        {
            ...ticket,
            watches: [...(ticket.watches ?? []), watch],
            watchCount: count,
        },
        [Work.ArmWatch({ watchId: watch.id, due: now + spec.every * 1000 })]
    );
};

/** Cancel a watch the Ticket has. Refused for one it does not have. */
export const cancel = (ticket: Ticket | undefined, watchId: string): Step => {
    if (ticket === undefined) return refused("gone");

    if (!(ticket.watches ?? []).some((entry) => entry.id === watchId))
        return refused("not-current");

    return next(
        {
            ...ticket,
            watches: (ticket.watches ?? []).filter(
                (entry) => entry.id !== watchId
            ),
        },
        [Work.DropWatch({ watchId })]
    );
};

/** True while the Ticket has an active watch. */
export const watching = (ticket: Ticket): boolean =>
    (ticket.watches ?? []).length > 0;
