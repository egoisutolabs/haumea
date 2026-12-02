// Opening, ending, resuming and replacing: the Ticket-level steps of the lifecycle. Opening constructs an accepted
// Ticket with its first Assignment, Inputs and launch obligation.
import type { Assignment } from "../models/assignment.ts";
import type { Mandate } from "../models/mandate.ts";
import type { ChannelRef } from "../models/refs.ts";
import type { Ticket, TicketInput, TicketEnd } from "../models/ticket.ts";
import { next, Step, Work, refused } from "./step.ts";
import { current, isLive, newAssignment } from "./assignment.ts";
import { addInput } from "./execution.ts";
import { RECOVERY_NOTE } from "./restart.ts";
import { cancelWaits, withoutWait } from "./waiting.ts";

/** What an accepted Eval knows about the Ticket it opens. */
export interface Opening {
    readonly id: string;
    readonly title: string;
    readonly mandate: Mandate;
    readonly originTriggerId: string;
    readonly thread: string;
    readonly channels: ReadonlyArray<ChannelRef>;
    readonly inputs: ReadonlyArray<TicketInput>;
}

/** A new Ticket with its first, pending Assignment, which owes its launch. */
export const open = (opening: Opening, at: string): Step => {
    const first: Assignment = {
        id: `${opening.id}:a0`,
        state: "pending",
        createdAt: at,
    };

    const ticket: Ticket = {
        id: opening.id,
        title: opening.title,
        mandate: opening.mandate,
        originTriggerId: opening.originTriggerId,
        threads: [opening.thread],
        channels: opening.channels,
        reports: [],
        assignments: [first],
        inputs: opening.inputs,
        undelivered: opening.inputs.map((input) => input.id),
    };

    return next(ticket, [Work.Start({ assignment: first })]);
};

/** End an open Ticket and every Assignment that has not ended; its wait ends with it. */
export const end = (
    ticket: Ticket,
    how: Pick<TicketEnd, "by" | "outcome">,
    reason: string,
    at: string
): Step => {
    if (ticket.ended !== undefined) return refused("ended");

    const stopping = (ticket.assignments ?? []).filter(
        (assignment) => assignment.state !== "ended"
    );

    const ended: Ticket = {
        ...withoutWait(ticket),
        ended: { ...how, at },
        undelivered: [],
        assignments: (ticket.assignments ?? []).map((assignment) =>
            assignment.state === "ended"
                ? assignment
                : {
                      ...assignment,
                      state: "ended" as const,
                      endedAt: at,
                      endedReason: reason,
                  }
        ),
    };

    // A watch belongs to the Ticket: its end stops them all.
    const { watches, ...rest } = ended;

    return next(rest, [
        ...cancelWaits(ticket),
        ...(watches ?? []).map((watch) =>
            Work.DropWatch({ watchId: watch.id })
        ),
        ...stopping.map((assignment) => Work.Stop({ assignment, reason })),
    ]);
};

/**
 * Resume an ended Ticket under its unchanged Mandate, with a new Assignment that gets `input` at its launch
 * (dsh `wake`). The caller checks that the Mandate still holds and that no person stopped the Ticket.
 */
export const resume = (
    ticket: Ticket,
    input: TicketInput,
    at: string
): Step => {
    if (ticket.ended === undefined) return refused("not-current");

    const { ended: _ended, ...reopened } = withoutWait(ticket);
    const fresh = newAssignment(reopened, at);
    const withInput = addInput(fresh.ticket, input, false);

    return Step.$is("Next")(withInput)
        ? next(withInput.ticket, [Work.Start({ assignment: fresh.assignment })])
        : withInput;
};

/**
 * End the current, live Assignment and append a new one that gets the recovery note first, then owes its launch.
 * A wait for confirmation belonged to the ended attempt, so it ends too.
 */
export const replace = (
    ticket: Ticket | undefined,
    assignmentId: string,
    reason: string,
    at: string,
    note: string = RECOVERY_NOTE
): Step => {
    const found = current(ticket, assignmentId, "live");

    if (!isLive(found)) return refused(found.reason);

    const old = found.assignment;

    const fresh = newAssignment(
        {
            ...withoutWait(found.ticket),
            assignments: (found.ticket.assignments ?? []).map((entry) =>
                entry.id === old.id
                    ? {
                          ...entry,
                          state: "ended" as const,
                          endedAt: at,
                          endedReason: reason,
                      }
                    : entry
            ),
        },
        at
    );

    const noted = addInput(
        fresh.ticket,
        {
            id: `note:restart:${fresh.assignment.id}`,
            kind: "note",
            at,
            text: note,
        },
        false
    );

    if (!Step.$is("Next")(noted)) return noted;

    return next(noted.ticket, [
        ...cancelWaits(found.ticket),
        Work.Stop({ assignment: old, reason }),
        Work.Start({ assignment: fresh.assignment }),
    ]);
};
