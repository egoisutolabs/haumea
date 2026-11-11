// The Threads a Source bound to a Ticket, such as its pull request (dsh `follows`, `followsDone`, `threadClosed`).
// A `ready` ends the Ticket only once it is done with them; the close that makes it done ends the Ticket itself.
import {
    currentAssignment,
    isOpen,
    type Follow,
    type Ticket,
} from "../models/ticket.ts";
import { settled } from "./restart.ts";
import { next, refused, type Step } from "./step.ts";

/**
 * How a Ticket that follows Threads is done with them: once no Thread it opened (`own`) is still open, or, when it
 * opened none, once every one it follows closed. It ends as the latest close did; `undefined` while it is not done,
 * or when it follows nothing.
 */
export const followsDone = (ticket: Ticket): Follow["closed"] => {
    const follows = ticket.follows ?? [];
    const own = follows.filter((follow) => follow.own);
    const counted = own.length > 0 ? own : follows;

    if (
        counted.length === 0 ||
        counted.some((follow) => follow.closed === undefined)
    )
        return undefined;

    return counted
        .flatMap((follow) =>
            follow.closed === undefined ? [] : [follow.closed]
        )
        .sort((left, right) => left.at.localeCompare(right.at))
        .at(-1);
};

/** True while the Ticket's current Assignment works and has not reported a settled state (dsh `unfinished`). */
export const unfinished = (ticket: Ticket): boolean => {
    const assignment = currentAssignment(ticket);

    return (
        assignment !== undefined &&
        assignment.state !== "ended" &&
        !settled(assignment)
    );
};

/**
 * Whether another open Ticket owns the Thread already: a Thread that a Source binds, such as a pull request,
 * belongs to at most one open Ticket (dsh), so two agents do not both take its close as the end of their work.
 */
export const ownedByOther = (
    open: ReadonlyArray<Ticket>,
    ticketId: string,
    thread: string
): boolean =>
    open.some(
        (other) =>
            other.id !== ticketId &&
            (other.follows ?? []).some(
                (follow) =>
                    follow.thread === thread &&
                    follow.own &&
                    follow.closed === undefined
            )
    );

/** The Ticket follows `thread`, `own` when it opened it. A closed follow that is bound again is open again. */
export const bind = (
    ticket: Ticket | undefined,
    thread: string,
    own: boolean
): Step => {
    if (ticket === undefined) return refused("gone");

    if (!isOpen(ticket)) return refused("ended");

    const others = (ticket.follows ?? []).filter(
        (follow) => follow.thread !== thread
    );

    const before = (ticket.follows ?? []).find(
        (follow) => follow.thread === thread
    );

    return next({
        ...ticket,
        follows: [...others, { thread, own: own || before?.own === true }],
    });
};

/** A Thread the Ticket follows closed. Refused when the Ticket does not follow it open. */
export const threadClosed = (
    ticket: Ticket,
    thread: string,
    outcome: Follow["closed"] extends infer C
        ? C extends { outcome: infer O }
            ? O
            : never
        : never,
    at: string
): Step => {
    const follow = (ticket.follows ?? []).find(
        (entry) => entry.thread === thread && entry.closed === undefined
    );

    if (follow === undefined) return refused("not-current");

    return next({
        ...ticket,
        follows: (ticket.follows ?? []).map((entry) =>
            entry === follow ? { ...entry, closed: { at, outcome } } : entry
        ),
    });
};
