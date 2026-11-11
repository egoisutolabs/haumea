// The notes a Ticket gets from outside a conversation: a Policy change, a person's status request, a person's fact.
// A note is information for the worker; it grants nothing.
import { Effect } from "effect";
import { currentAssignment, isOpen, type Ticket } from "../models/ticket.ts";
import type { EnginePart } from "./part.ts";
import type { Tickets } from "./tickets.ts";

/** The note a status request gives the worker (dsh `STATUS_REQUEST`). */
export const STATUS_REQUEST =
    "A person asks for the status of this Ticket. Report it with haumea_report (waiting, with where the work stands). This is a status request only: do not resume the work or act on any system.";

export const notesPart = (part: EnginePart, tickets: Tickets) => {
    const { store, now, command } = part;

    /** When a Ticket was accepted: the time of its first Assignment. */
    const accepted = (ticket: Ticket): string =>
        ticket.assignments?.[0]?.createdAt ?? "";

    /** The Policy changed: each open Ticket accepted under another version gets a note, oldest first (dsh `policyChanged`). */
    const policyChanged = (from: string, to: string) =>
        command(() =>
            Effect.gen(function* () {
                const at = yield* now;

                const open = (yield* store.openTickets)
                    .filter((ticket) => ticket.mandate.policyVersion !== to)
                    // In the order they were accepted (dsh), not by id.
                    .sort((left, right) =>
                        accepted(left).localeCompare(accepted(right))
                    );

                // One note for each Ticket and version: the dashboard's save and the runtime's watch of a save
                // from the command line can both tell of one change.
                for (const ticket of open)
                    yield* tickets.addInput(ticket, {
                        id: `note:policy:${ticket.id}:${to}`,
                        kind: "note",
                        at,
                        text: `The Policy changed (${from} → ${to}). Check that the rules this Ticket was accepted under still hold before you act on a system.`,
                    });
            })
        );

    /** Ask a waiting worker where the work stands (dsh `requestStatus`). Answers `false` unless it waits. */
    const requestStatus = (ticketId: string) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                const assignment =
                    ticket === undefined
                        ? undefined
                        : currentAssignment(ticket);

                if (
                    ticket === undefined ||
                    !isOpen(ticket) ||
                    assignment?.state !== "running" ||
                    assignment.report?.state !== "waiting"
                )
                    return false;

                const at = yield* now;

                yield* tickets.addInput(ticket, {
                    id: `note:status:${ticketId}:${at}`,
                    kind: "note",
                    at,
                    text: STATUS_REQUEST,
                });

                return true;
            })
        );

    /** Give an open Ticket a fact as a note (dsh `note`). It grants nothing. Answers `false` for an ended Ticket. */
    const note = (ticketId: string, text: string) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                if (ticket === undefined || !isOpen(ticket)) return false;

                const at = yield* now;

                yield* tickets.addInput(ticket, {
                    id: `note:person:${ticketId}:${at}`,
                    kind: "note",
                    at,
                    text: `A person notes: ${text}`,
                });

                return true;
            })
        );

    return { policyChanged, requestStatus, note };
};
