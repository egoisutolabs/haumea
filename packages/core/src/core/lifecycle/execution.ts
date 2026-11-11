// The steps of a running attempt: its start, the Inputs it gets, and their delivery.
import type { Assignment } from "../models/assignment.ts";
import {
    currentAssignment,
    isOpen,
    type Ticket,
    type TicketInput,
} from "../models/ticket.ts";
import { current, isLive, withAssignment } from "./assignment.ts";
import { next, refused, Work, type Step } from "./step.ts";

/**
 * The launch of an Assignment ended: it runs, and the Inputs that wait go to it (dsh `started`). A second call
 * keeps the first `startedAt`.
 */
export const start = (
    ticket: Ticket | undefined,
    assignmentId: string,
    at: string
): Step => {
    const found = current(ticket, assignmentId, "live");

    if (!isLive(found)) return refused(found.reason);

    const started: Assignment = {
        ...found.assignment,
        state: "running",
        startedAt: found.assignment.startedAt ?? at,
    };

    const updated = withAssignment(found.ticket, started);

    return next(
        updated,
        (updated.undelivered ?? []).length > 0
            ? [Work.Deliver({ assignment: started })]
            : []
    );
};

/** The session of the running Assignment holds these Inputs (dsh `delivered`). */
export const delivered = (
    ticket: Ticket | undefined,
    assignmentId: string,
    inputIds: ReadonlyArray<string>,
    at: string
): Step => {
    const found = current(ticket, assignmentId, "running");

    if (!isLive(found)) return refused(found.reason);

    const ids = new Set(inputIds);

    return next({
        ...withAssignment(found.ticket, {
            ...found.assignment,
            deliveredAt: at,
        }),
        undelivered: (found.ticket.undelivered ?? []).filter(
            (id) => !ids.has(id)
        ),
        inputs: (found.ticket.inputs ?? []).map((input) =>
            ids.has(input.id) ? { ...input, deliveredTo: assignmentId } : input
        ),
    });
};

/**
 * Add an Input one time, and owe its delivery to the current Assignment unless `deliver` is false (a caller that
 * queues a launch, which delivers at its start). An Input already there changes nothing.
 */
export const addInput = (
    ticket: Ticket,
    input: TicketInput,
    deliver: boolean,
    /** Keep the Input back: the Ticket waits for a person, and this is not a person's message. */
    hold = false
): Step => {
    if ((ticket.inputs ?? []).some((entry) => entry.id === input.id))
        return next(ticket);

    const inputs = [...(ticket.inputs ?? []), input];

    if (hold)
        return next({
            ...ticket,
            inputs,
            held: [...(ticket.held ?? []), input.id],
        });

    // What was held goes with this Input, in the order it came.
    const { held = [], ...rest } = ticket;

    const updated: Ticket = {
        ...rest,
        inputs,
        undelivered: [...(ticket.undelivered ?? []), ...held, input.id],
    };

    const assignment = currentAssignment(updated);

    return deliver &&
        isOpen(updated) &&
        assignment !== undefined &&
        assignment.state !== "ended"
        ? next(updated, [Work.Deliver({ assignment })])
        : next(updated);
};
