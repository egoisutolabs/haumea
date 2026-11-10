// The Executor port: what runs Assignments, and what the Engine gives it and gets from it.
import { Context, type Effect } from "effect";
import type { Owed } from "../lifecycle/restart.ts";
import type { Assignment } from "../models/assignment.ts";
import type { Report } from "../models/report.ts";
import type { Ticket } from "../models/ticket.ts";

/** Context for a Ticket's Executor: a person's message, a context message, or a host note. */
export interface Input {
    readonly id: string;
    readonly text: string;
    readonly from: string;
    readonly human: boolean;
    /** Set when the message comes from a Thread that the Ticket follows only for context. */
    readonly context?: boolean;
}

/**
 * Runs Assignments (dsh's `Executor` port). The Engine calls it inside its transactions, so each method only queues
 * work, as a durable effect; the work reports back through the Engine's callbacks (`assignmentStarted`,
 * `inputsDelivered`, `report`). Concurrency, sessions and tools are the Executor's own concern.
 */
export class Executor extends Context.Service<
    Executor,
    {
        /** Queue the launch of a pending Assignment. */
        readonly start: (
            ticket: Ticket,
            assignment: Assignment
        ) => Effect.Effect<void>;
        /** Queue the delivery of the Ticket's `undelivered` Inputs to the Assignment, once it runs. */
        readonly deliver: (
            ticket: Ticket,
            assignment: Assignment
        ) => Effect.Effect<void>;
        /** Queue the end of an Assignment's run. Called after the Assignment ended in the domain. */
        readonly stop: (
            ticket: Ticket,
            assignment: Assignment,
            reason: string
        ) => Effect.Effect<void>;
        /** The Inputs of a Ticket that its agent session holds but did not take into a turn yet, by id. */
        readonly unread: (
            ticketId: string
        ) => Effect.Effect<ReadonlyArray<string>>;
        /**
         * What the Executor holds for the Assignment: a launch or a delivery it queued and did not do yet, and the
         * Assignment that a session of this process runs. The self-repair pass reads it.
         */
        readonly holds: (
            ticketId: string,
            assignmentId: string
        ) => Effect.Effect<Owed>;
        /** What the agent of a Ticket does now, when this process runs an Assignment of it. The stall watch reads it. */
        readonly activity: (
            ticketId: string
        ) => Effect.Effect<Activity | undefined>;
    }
>()("haumea/Executor") {}

/** The live state of a Ticket's agent session, as this process sees it. It is not durable. */
export interface Activity {
    readonly assignmentId: string;
    /** True while a run of the agent is active. */
    readonly running: boolean;
    /** When the session last made progress: a message joined its history, or a run started or ended. */
    readonly lastProgressAt: number;
    /** The tool call that runs now, and since when. */
    readonly tool?: { readonly name: string; readonly since: number };
}

/** A Report from an Executor, as the Engine receives it. */
export type ReportInput = Omit<Report, "at">;
