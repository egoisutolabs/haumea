// The agent session of a Ticket, and the sessions of this process: at most one for each Ticket, bound to one
// Assignment.
import { Clock, Effect, FiberMap } from "effect";
import type { Journal } from "../agent/journal.ts";
import { newAgentState, type AgentState } from "../agent/loop.ts";
import type { Ticket } from "../core/models/ticket.ts";
import type { Activities } from "./activity.ts";
import type { Uncertain } from "./runtime.ts";

export interface Session {
    ticket: Ticket;
    /** The Assignment the session runs. Only its reports and its Inputs count. */
    readonly assignmentId: string;
    readonly agent: AgentState;
    /** True while a `drive` of this Ticket is active. It changes only where no other fiber can run. */
    running: boolean;
    /** True once the current run made a Report other than `progress`. */
    reported: boolean;
    /** Whether the run holds a worker slot now, and how many of its calls wait outside it (`slots.ts`). */
    slot: boolean;
    waits: number;
    /** The Approvals of the calls they allowed, by call id, until each call's intent is written. */
    readonly approved: Map<string, string>;
    /** When the session last made progress, in epoch milliseconds. */
    lastProgressAt: number;
    /** The tool call that runs now. */
    tool: { readonly name: string; readonly since: number } | undefined;
}

/** The sessions of this process, by Ticket. */
export interface Sessions {
    readonly get: (ticketId: string) => Session | undefined;
    /** The session of the Assignment, with the calls its repair could not decide. A bound one has none. */
    readonly bind: (
        ticket: Ticket,
        assignmentId: string
    ) => Effect.Effect<{
        readonly session: Session;
        readonly uncertain: ReadonlyArray<Uncertain>;
    }>;
    /** End the Ticket's session: its run stops, and nothing shows it any more. */
    readonly drop: (ticketId: string) => Effect.Effect<void>;
}

/** `reconcile` repairs a Ticket's transcript before a new session reads it (`reconcile.ts`). */
export const sessionsOf = (deps: {
    readonly journal: Journal["Service"];
    readonly activities: Activities["Service"];
    readonly runs: FiberMap.FiberMap<string>;
    readonly reconcile: (
        ticket: Ticket
    ) => Effect.Effect<ReadonlyArray<Uncertain>>;
}): Sessions => {
    const { journal, activities, runs, reconcile } = deps;
    const sessions = new Map<string, Session>();

    const drop = (ticketId: string) =>
        Effect.gen(function* () {
            sessions.delete(ticketId);
            yield* activities.untrack(ticketId);
            yield* FiberMap.remove(runs, ticketId);
        });

    // A session of an earlier Assignment stops first; the new one starts from the stored transcript.
    const bind = (ticket: Ticket, assignmentId: string) =>
        Effect.gen(function* () {
            const existing = sessions.get(ticket.id);

            if (
                existing !== undefined &&
                existing.assignmentId === assignmentId
            ) {
                existing.ticket = ticket;

                return { session: existing, uncertain: [] };
            }

            if (existing !== undefined) yield* drop(ticket.id);

            const uncertain = yield* reconcile(ticket);

            const session: Session = {
                ticket,
                assignmentId,
                agent: yield* newAgentState(
                    yield* journal.transcript(ticket.id)
                ),
                running: false,
                reported: false,
                slot: false,
                waits: 0,
                approved: new Map(),
                lastProgressAt: yield* Clock.currentTimeMillis,
                tool: undefined,
            };

            sessions.set(ticket.id, session);
            yield* activities.track(ticket.id, session);

            return { session, uncertain };
        });

    return { get: (ticketId) => sessions.get(ticketId), bind, drop };
};
