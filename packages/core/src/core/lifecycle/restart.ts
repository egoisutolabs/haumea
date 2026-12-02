// What a restart and the self-repair pass do with an open Ticket (invariant 10: an explicit, recorded decision), and
// whether an Assignment still waits after its latest Report and Inputs.
import type { Assignment } from "../models/assignment.ts";
import { type Ticket, currentAssignment, isOpen } from "../models/ticket.ts";

/** The Report states after which an Assignment waits: a restart does not run it again (dsh `interrupted`). */
const SETTLED: ReadonlySet<string> = new Set([
    "waiting",
    "ready",
    "blocked",
    "failed",
]);

/** True when an Input reached the Assignment at or after its latest Report: it works again since that Report. */
export const overtaken = (assignment: Assignment): boolean =>
    assignment.report !== undefined &&
    assignment.deliveredAt !== undefined &&
    assignment.deliveredAt >= assignment.report.at;

/** True when the Assignment's latest Report makes it wait, and no Input reached it after that Report. */
export const settled = (assignment: Assignment): boolean =>
    assignment.report !== undefined &&
    SETTLED.has(assignment.report.state) &&
    !overtaken(assignment);

/**
 * True when the current Assignment waits for a person (dsh `waitsForPerson`): its latest Report is `blocked` or
 * `failed`, and no message came since that Report. A pending one in that state is a launch the host gave up on
 * (self-repair exhausted): a restart does not launch it again; a person's message does.
 */
export const waitsForPerson = (
    ticket: Ticket,
    assignment: Assignment
): boolean => {
    const report = assignment.report;

    if (report === undefined) return false;

    if (report.state !== "blocked" && report.state !== "failed") return false;

    // A message that came since the Report releases the wait (dsh: a person's message after the report). A held
    // Input is a machine's: it releases nothing.
    const held = new Set(ticket.held ?? []);

    const since = (ticket.inputs ?? []).some(
        (input) =>
            input.kind === "trigger" &&
            input.context !== true &&
            !held.has(input.id) &&
            input.at > report.at
    );

    return !since && !overtaken(assignment);
};

/** The note that a restarted Assignment gets first (dsh's recovery note). */
export const RECOVERY_NOTE =
    "The host restarted while this Ticket ran. Check the state of the systems you changed before you repeat any action. Do not repeat an action that is complete. Continue the work and report its state.";

/** The note a new Assignment gets when a person asks to try again (dsh `retryTicket`). */
export const RETRY_NOTE =
    "A person asked to try this work again. Read the earlier Reports of this Ticket, check the state of the systems you changed, and continue. Do not repeat an action that is complete.";

/**
 * The restart rule of an open Ticket (dsh `interrupted`):
 * - `launch`: a pending Assignment launches again;
 * - `deliver`: a settled one keeps waiting, and gets the Inputs that wait;
 * - `keep`: a settled one keeps waiting;
 * - `replace`: any other running one is replaced, and the new one gets the recovery note first;
 * - `none`: an ended Ticket, or no live Assignment.
 */
export type RestartCase = "none" | "launch" | "deliver" | "keep" | "replace";

/** Choose the recorded restart action for the current Assignment. */
export const restartCase = (ticket: Ticket | undefined): RestartCase => {
    if (ticket === undefined || !isOpen(ticket)) return "none";

    const assignment = currentAssignment(ticket);

    if (assignment === undefined || assignment.state === "ended") return "none";

    if (assignment.state === "pending")
        return waitsForPerson(ticket, assignment) ? "none" : "launch";

    if (!settled(assignment)) return "replace";

    return (ticket.undelivered ?? []).length > 0 ? "deliver" : "keep";
};

/** The kinds of work that the self-repair pass finds without an owner. */
export type RepairKind = "launch" | "delivery" | "run";

/** How many times the self-repair pass repairs one kind of finding since a Ticket's latest Report. */
export const MAX_REPAIRS = 2;

/** What the Executor holds for the current Assignment: queued work, and the session of this process, if any. */
export interface Owed {
    readonly launch: boolean;
    readonly delivery: boolean;
    /** The Assignment that a session of this process runs now. */
    readonly session?: string;
    /** Whether that session's runs go on now: a session whose run fiber ended runs nothing. */
    readonly running?: boolean;
}

/** What no record owns on an open Ticket, if anything. */
export const findingOf = (
    ticket: Ticket,
    owed: Owed
): RepairKind | undefined => {
    const assignment = currentAssignment(ticket);

    if (!isOpen(ticket) || assignment === undefined) return undefined;

    if (assignment.state === "ended") return undefined;

    // An Assignment that waits for a person is owned by that wait; a person's message releases it (dsh).
    if (waitsForPerson(ticket, assignment)) return undefined;

    if (assignment.state === "pending")
        return owed.launch ? undefined : "launch";

    if ((ticket.undelivered ?? []).length > 0 && !owed.delivery)
        return "delivery";

    if (settled(assignment) || owed.launch || owed.delivery) return undefined;

    // Running, not waiting, and no session of this process runs it, or its session's runs ended (a run fiber
    // that is gone, with no Report): nothing makes progress.
    return owed.session === assignment.id && owed.running !== false
        ? undefined
        : "run";
};

/** True when `kind` was repaired `MAX_REPAIRS` times since the Ticket's latest Report. */
export const exhausted = (ticket: Ticket, kind: RepairKind): boolean => {
    const since = (ticket.assignments ?? []).reduce(
        (latest, entry) =>
            entry.report !== undefined && entry.report.at > latest
                ? entry.report.at
                : latest,
        ""
    );

    const done = (ticket.repairs ?? []).filter(
        (entry) => entry.kind === kind && entry.at >= since
    ).length;

    return done >= MAX_REPAIRS;
};

/** The Ticket with one more repair of `kind` on its current Assignment. */
export const withRepair = (
    ticket: Ticket,
    kind: RepairKind,
    assignmentId: string,
    at: string
): Ticket => ({
    ...ticket,
    repairs: [...(ticket.repairs ?? []), { kind, assignmentId, at }],
});
