// An Assignment: one execution attempt of a Ticket.
import { Schema } from "effect";
import { Report } from "./report.ts";

/** An Assignment goes pending → running → ended, independently of its Ticket (dsh `Assignment`). */
export const AssignmentState = Schema.Literals(["pending", "running", "ended"]);

/**
 * One execution attempt of a Ticket: the binding of the Ticket to one run of its agent. A Ticket has several over
 * time. Only the current Assignment can report, take Inputs, or end the Ticket from the Executor's side.
 */
export const Assignment = Schema.Struct({
    id: Schema.String,
    state: AssignmentState,
    createdAt: Schema.String,
    startedAt: Schema.optionalKey(Schema.String),
    endedAt: Schema.optionalKey(Schema.String),
    endedReason: Schema.optionalKey(Schema.String),
    /** The latest Report of this Assignment. */
    report: Schema.optionalKey(Report),
    /** When Inputs last reached its agent. One at or after `report.at` means the agent is busy since that Report. */
    deliveredAt: Schema.optionalKey(Schema.String),
});

export type Assignment = typeof Assignment.Type;
