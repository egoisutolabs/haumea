// A Ticket: a unit of authorized work, its Inputs (the input record and its delivery identity), its end, and the reads
// on it.
import { Schema } from "effect";
import { Assignment } from "./assignment.ts";
import { Mandate } from "./mandate.ts";
import { ChannelRef } from "./refs.ts";
import { Report } from "./report.ts";
import { Watch } from "./watch.ts";

/**
 * Context for a Ticket: a Trigger on one of its Threads (its id is the Trigger id), or a note of the host, such
 * as the recovery note of a restart. `deliveredTo` is the Assignment that holds it. Whether its agent read it is the
 * agent session's record (the Journal), not the Ticket's.
 */
export const TicketInput = Schema.Struct({
    id: Schema.String,
    kind: Schema.Literals(["trigger", "note"]),
    at: Schema.String,
    /** For a note: its text. */
    text: Schema.optionalKey(Schema.String),
    /** For a Trigger: it reached the Ticket only on a Thread the Ticket follows for context. */
    context: Schema.optionalKey(Schema.Boolean),
    deliveredTo: Schema.optionalKey(Schema.String),
});

/** A stored Trigger or host note delivered to an Assignment. */
export type TicketInput = typeof TicketInput.Type;

/** Who ended a Ticket. Only `person` withdraws its Mandate. */
export const EndedBy = Schema.Literals(["executor", "person", "policy"]);

/** Who ended a Ticket. */
export type EndedBy = typeof EndedBy.Type;

/** The recorded actor, outcome and time of a Ticket's end. */
export const TicketEnd = Schema.Struct({
    by: EndedBy,
    outcome: Schema.Literals([
        "completed",
        "dropped",
        "stopped",
        "revoked",
        "failed",
    ]),
    at: Schema.String,
});

/** The recorded end of a Ticket. */
export type TicketEnd = typeof TicketEnd.Type;

/**
 * A Thread a Source bound to a Ticket (dsh `Follow`): `own` when the Ticket opened it, such as its own pull request,
 * and when and how it closed.
 */
export const Follow = Schema.Struct({
    thread: Schema.String,
    own: Schema.Boolean,
    closed: Schema.optionalKey(
        Schema.Struct({
            at: Schema.String,
            outcome: Schema.Literals(["merged", "closed"]),
        })
    ),
});

/** A Source-bound Thread and its close, if any. */
export type Follow = typeof Follow.Type;

/** A unit of authorized work. Only an accepted Eval creates one. */
export const Ticket = Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    mandate: Mandate,
    originTriggerId: Schema.String,
    threads: Schema.Array(Schema.String),
    channels: Schema.Array(ChannelRef),
    reports: Schema.Array(Report),
    ended: Schema.optionalKey(TicketEnd),
    /** Its execution attempts, oldest first. The last one is the current one. */
    assignments: Schema.optionalKey(Schema.Array(Assignment)),
    /** Every Input it got, oldest first. */
    inputs: Schema.optionalKey(Schema.Array(TicketInput)),
    /** The Inputs not yet handed to a running Assignment, in delivery order. The delivery effect owns them. */
    undelivered: Schema.optionalKey(Schema.Array(Schema.String)),
    /**
     * The Inputs of machines (events, bots, context) that came while the Ticket waits for a person after a
     * `blocked` or `failed` Report. They do not wake its agent: they go with the next message of a person, or
     * with a retry (dsh's hold).
     */
    held: Schema.optionalKey(Schema.Array(Schema.String)),
    /**
     * What the self-repair pass did to keep the work owned: a kind, the Assignment it found, and when.
     */
    repairs: Schema.optionalKey(
        Schema.Array(
            Schema.Struct({
                kind: Schema.Literals(["launch", "delivery", "run"]),
                assignmentId: Schema.String,
                at: Schema.String,
            })
        )
    ),
    /**
     * External calls whose outcome is unknown: a crash cut them after their intent and before their outcome.
     * They stay with the Ticket after it ends, until a person checks them (invariant 5).
     */
    uncertain: Schema.optionalKey(
        Schema.Array(
            Schema.Struct({
                callId: Schema.String,
                tool: Schema.String,
                at: Schema.String,
                /**
                 * When the call was settled: a person said they checked the system for its effect, or the tool's
                 * own lookup answered. The record stays. Until then the host runs no new call of this tool for the
                 * Ticket, and the Ticket cannot report `ready`.
                 */
                checkedAt: Schema.optionalKey(Schema.String),
                /** What the person found, when they said it: the call took effect (`done`), or it did not. */
                outcome: Schema.optionalKey(
                    Schema.Literals(["done", "not done"])
                ),
            })
        )
    ),
    /**
     * When the retention pass removed the Ticket's Journal (its transcript and tool results), if it did. The
     * Reports and their evidence quotes stay; the agent's steps and the full results cannot be read any more.
     */
    journalClearedAt: Schema.optionalKey(Schema.String),
    /**
     * A `ready` result that waits for confirmation: the next `recovered` event on `thread` ends the
     * Ticket, a `failing` one gives the work back to the agent, and at `until` a person is asked one time.
     * Any later Report of the Ticket ends the wait.
     */
    verifying: Schema.optionalKey(
        Schema.Struct({
            assignmentId: Schema.String,
            thread: Schema.String,
            /** The `at` of the `ready` Report that waits. */
            since: Schema.String,
            until: Schema.String,
            asked: Schema.optionalKey(Schema.Boolean),
        })
    ),
    /** The active watches of the Ticket (`haumea_watch`). The Ticket does not end at `ready` while it has one. */
    watches: Schema.optionalKey(Schema.Array(Watch)),
    /** How many watches the Ticket set, for their ids. */
    watchCount: Schema.optionalKey(Schema.Number),
    /**
     * The Threads a Source bound to the Ticket, such as its pull request (dsh `follows`). A `ready` ends the Ticket
     * only once `followsDone` holds; the close that makes it hold ends the Ticket with that outcome.
     */
    follows: Schema.optionalKey(Schema.Array(Follow)),
});

/** The stored unit of authorized work. */
export type Ticket = typeof Ticket.Type;

/** True while a Ticket has not ended. */
export const isOpen = (ticket: Ticket): boolean => ticket.ended === undefined;

/** One call of a Ticket whose outcome is unknown. */
export type UncertainCall = NonNullable<Ticket["uncertain"]>[number];

/**
 * The calls of a Ticket whose outcome is unknown and that nobody settled: no person checked them, and no lookup
 * of their tool answered. While a Ticket has one for a tool, a new call of that tool could do the same write a
 * second time, and the Ticket's work is not known to be done.
 */
export const unsettledCalls = (
    ticket: Ticket | undefined
): ReadonlyArray<UncertainCall> =>
    (ticket?.uncertain ?? []).filter((entry) => entry.checkedAt === undefined);

/** The current Assignment of a Ticket: the latest one. */
export const currentAssignment = (ticket: Ticket): Assignment | undefined =>
    (ticket.assignments ?? []).at(-1);

/** True when a person stopped the Ticket, so it takes no more Inputs and never resumes. */
export const stoppedByPerson = (ticket: Ticket): boolean =>
    ticket.ended?.by === "person";
