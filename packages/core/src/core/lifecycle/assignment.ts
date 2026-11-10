// The live-Assignment rule (invariant 4: only the current attempt advances work), and new Assignments.
import { Data } from "effect";
import type { Assignment } from "../models/assignment.ts";
import { currentAssignment, isOpen, type Ticket } from "../models/ticket.ts";
import type { Refusal } from "./step.ts";

/**
 * What an operation needs of the Assignment it names:
 * - `pending`: not started yet (a launch);
 * - `running`: started (a Report, a delivery);
 * - `live`: pending or running, not ended.
 */
export type Need = "pending" | "running" | "live";

/** The Ticket and its current Assignment, when the operation may act on them. */
export type Lookup = Data.TaggedEnum<{
    Live: { readonly ticket: Ticket; readonly assignment: Assignment };
    Refused: { readonly reason: Refusal };
}>;

export const Lookup = Data.taggedEnum<Lookup>();

/** True when `current` found the Assignment the operation may act on. */
export const isLive = Lookup.$is("Live");

const no = (reason: Refusal): Lookup => Lookup.Refused({ reason });

/** The one check of invariant 4: an open Ticket, its current Assignment, in the state the operation needs. */
export const current = (
    ticket: Ticket | undefined,
    assignmentId: string,
    need: Need
): Lookup => {
    if (ticket === undefined) return no("gone");

    if (!isOpen(ticket)) return no("ended");

    const assignment = currentAssignment(ticket);

    if (assignment === undefined || assignment.id !== assignmentId)
        return no("not-current");

    if (assignment.state === "ended") return no("finished");

    if (need === "running" && assignment.state !== "running")
        return no("not-started");

    if (need === "pending" && assignment.state !== "pending")
        return no("finished");

    return Lookup.Live({ ticket, assignment });
};

/** The Ticket with `assignment` in place of the entry of the same id, or appended. */
export const withAssignment = (
    ticket: Ticket,
    assignment: Assignment
): Ticket => ({
    ...ticket,
    assignments: [
        ...(ticket.assignments ?? []).filter(
            (entry) => entry.id !== assignment.id
        ),
        assignment,
    ],
});

/** A new pending Assignment, appended as the current one (dsh `newAssignment`). */
/** A Ticket and one of its Assignments. */
export interface WithAssignment {
    readonly ticket: Ticket;
    readonly assignment: Assignment;
}

export const newAssignment = (ticket: Ticket, at: string): WithAssignment => {
    const assignment: Assignment = {
        id: `${ticket.id}:a${(ticket.assignments ?? []).length}`,
        state: "pending",
        createdAt: at,
    };

    return { ticket: withAssignment(ticket, assignment), assignment };
};
