// A `ready` result that waits for its confirmation. The wait belongs to the Assignment that set it:
// once that attempt is not current, the wait asks no one and confirms nothing.
import type { Signal, Trigger } from "../models/trigger.ts";
import { currentAssignment, isOpen, type Ticket } from "../models/ticket.ts";
import { next, refused, Work, type Step } from "./step.ts";

/** The Ticket without its wait for a confirmation. */
export const withoutWait = (ticket: Ticket): Ticket => {
    const { verifying: _wait, ...rest } = ticket;

    return rest;
};

/** The work that removes the timer of the Ticket's wait, when it has one. */
export const cancelWaits = (ticket: Ticket): ReadonlyArray<Work> =>
    ticket.verifying === undefined ? [] : [Work.CancelWait()];

/** The live wait of a Ticket: set, on an open Ticket, by its current Assignment. */
const liveWait = (ticket: Ticket) => {
    const wait = ticket.verifying;
    const assignment = currentAssignment(ticket);

    return isOpen(ticket) &&
        wait !== undefined &&
        assignment !== undefined &&
        assignment.state !== "ended" &&
        assignment.id === wait.assignmentId
        ? wait
        : undefined;
};

/**
 * Wait for an event on `thread` until `due` (epoch ms). The Report at `since` is the result that waits. The caller
 * has subscribed the Ticket to the Thread.
 */
export const wait = (
    ticket: Ticket,
    assignmentId: string,
    thread: string,
    since: string,
    due: number
): Step =>
    next(
        {
            ...ticket,
            verifying: {
                assignmentId,
                thread,
                since,
                until: new Date(due).toISOString(),
            },
        },
        [Work.ScheduleWait({ due, since })]
    );

/** A Trigger confirmed the live wait: the Ticket loses the wait and its timer. The caller ends the Ticket or gives it the event. */
export const waitConfirmed = (ticket: Ticket): Step =>
    next(withoutWait(ticket), cancelWaits(ticket));

/** The signal of a Trigger that ends the live wait of a Ticket, if it is one. */
export const confirmationOf = (
    ticket: Ticket,
    trigger: Trigger
): Signal | undefined => {
    const live = liveWait(ticket);

    return live !== undefined && trigger.threads.includes(live.thread)
        ? trigger.signal
        : undefined;
};

/**
 * The wait ran out: mark it asked, so a person is asked one time. Refused unless `since` names the live wait and
 * no one was asked yet. A later `recovered` event still ends the wait.
 */
export const ask = (ticket: Ticket | undefined, since: string): Step => {
    if (ticket === undefined) return refused("gone");

    if (!isOpen(ticket)) return refused("ended");

    const live = liveWait(ticket);

    if (live === undefined || live.since !== since || live.asked === true)
        return refused("stale-wait");

    return next({ ...ticket, verifying: { ...live, asked: true } });
};
