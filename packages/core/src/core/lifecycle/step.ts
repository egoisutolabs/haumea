// What a Ticket lifecycle transition answers: a named refusal, or the new Ticket and the follow-up work it owes.
import { Data } from "effect";
import type { Assignment } from "../models/assignment.ts";
import type { Ticket } from "../models/ticket.ts";

/** Why a transition did not apply. Each guard names its reason, so tests and logs can tell them apart. */
export type Refusal =
    /** No Ticket of that id. */
    | "gone"
    /** The Ticket ended. */
    | "ended"
    /** The Assignment is not the Ticket's current one (a replaced or stale attempt). */
    | "not-current"
    /** The Assignment has not started yet. */
    | "not-started"
    /** The Assignment already ended. */
    | "finished"
    /** The confirmation wait the caller names is not the Ticket's live wait. */
    | "stale-wait";

/**
 * Follow-up work on the Ticket's execution, for the Engine to do in the same transaction, after it saves the Ticket.
 * Messages, Decisions, Threads and ownership are the Engine's, not the lifecycle's.
 */
export type Work = Data.TaggedEnum<{
    /** Queue the launch of a pending Assignment. */
    Start: { readonly assignment: Assignment };
    /** Queue the delivery of the Ticket's undelivered Inputs to the Assignment. */
    Deliver: { readonly assignment: Assignment };
    /** Queue the end of an Assignment's run. */
    Stop: { readonly assignment: Assignment; readonly reason: string };
    /** Set the confirmation timer of the Ticket's wait. */
    ScheduleWait: { readonly due: number; readonly since: string };
    /** Remove the confirmation timer of the Ticket's wait. */
    CancelWait: {};
    /** Set the timer of the Ticket's next poll of a watch. */
    ArmWatch: { readonly watchId: string; readonly due: number };
    /** Remove the timer of a watch that ended. */
    DropWatch: { readonly watchId: string };
}>;

export const Work = Data.taggedEnum<Work>();

/** The answer of a transition. */
export type Step = Data.TaggedEnum<{
    Refused: { readonly reason: Refusal };
    Next: { readonly ticket: Ticket; readonly work: ReadonlyArray<Work> };
}>;

export const Step = Data.taggedEnum<Step>();

export const refused = (reason: Refusal): Step => Step.Refused({ reason });

export const next = (ticket: Ticket, work: ReadonlyArray<Work> = []): Step =>
    Step.Next({ ticket, work });
