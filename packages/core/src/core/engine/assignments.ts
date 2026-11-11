// Assignments (dsh `Assignments`): the Executor's facts about a Ticket's Assignments. The part also carries what the
// facts lead to, each in its own module: Reports (`reports.ts`), the restart rule (`restart.ts`) and the self-repair
// pass (`repair.ts`).
import { Effect } from "effect";
import { current, isLive } from "../lifecycle/assignment.ts";
import * as Execution from "../lifecycle/execution.ts";
import { next } from "../lifecycle/step.ts";
import type { EnginePart } from "./part.ts";
import { repairPart } from "./repair.ts";
import type { Replies } from "./replies.ts";
import { reportsPart } from "./reports.ts";
import { restartPart } from "./restart.ts";
import type { Tickets } from "./tickets.ts";

export const assignmentsPart = (
    part: EnginePart,
    tickets: Tickets,
    replies: Replies
) => {
    const { store, now, command, apply } = part;
    const reports = reportsPart(part, tickets, replies);

    /** The launch of an Assignment ended: it runs, and the Inputs that wait go to it (dsh `started`). */
    const assignmentStarted = (ticketId: string, assignmentId: string) =>
        command(() =>
            Effect.gen(function* () {
                yield* apply(
                    Execution.start(
                        yield* store.ticket(ticketId),
                        assignmentId,
                        yield* now
                    )
                );
            })
        );

    /** The session of the current Assignment holds these Inputs (dsh `delivered`). A stale delivery changes nothing. */
    const inputsDelivered = (
        ticketId: string,
        assignmentId: string,
        inputIds: ReadonlyArray<string>
    ) =>
        command(() =>
            Effect.gen(function* () {
                yield* apply(
                    Execution.delivered(
                        yield* store.ticket(ticketId),
                        assignmentId,
                        inputIds,
                        yield* now
                    )
                );
            })
        );

    /** `work` for the Ticket's live Assignment only, the check and the work in one transaction (invariant 4). */
    const asAssignment = <A>(
        ticketId: string,
        assignmentId: string,
        stale: A,
        work: Effect.Effect<A>
    ) =>
        command(() =>
            Effect.gen(function* () {
                const found = current(
                    yield* store.ticket(ticketId),
                    assignmentId,
                    "live"
                );

                return isLive(found) ? yield* work : stale;
            })
        );

    /** External calls a crash or a stop cut before their outcome: they stay on the Ticket for a person (invariant 5). */
    const recordUncertain = (
        ticketId: string,
        calls: ReadonlyArray<{ readonly callId: string; readonly tool: string }>
    ) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                if (ticket === undefined) return;

                const known = new Set(
                    (ticket.uncertain ?? []).map((entry) => entry.callId)
                );

                const at = yield* now;

                const added = calls.flatMap((call) =>
                    known.has(call.callId) ? [] : [{ ...call, at }]
                );

                if (added.length === 0) return;

                yield* apply(
                    next({
                        ...ticket,
                        uncertain: [...(ticket.uncertain ?? []), ...added],
                    })
                );
                yield* Effect.logWarning(
                    "external calls with unknown outcome",
                    {
                        ticket: ticketId,
                        calls: added.map(
                            (call) => `${call.tool} ${call.callId}`
                        ),
                    }
                );
            })
        );

    /** A person checked the system for a cut call's effect: the call stops asking for attention; its record stays. */
    const checkUncertain = (ticketId: string, callId: string) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                const open = (ticket?.uncertain ?? []).some(
                    (entry) =>
                        entry.callId === callId && entry.checkedAt === undefined
                );

                if (ticket === undefined || !open) return false;

                const at = yield* now;

                // A Ticket that ended keeps its record too, so this is a plain save, not a lifecycle step.
                yield* store.saveTicket({
                    ...ticket,
                    uncertain: (ticket.uncertain ?? []).map((entry) =>
                        entry.callId === callId
                            ? { ...entry, checkedAt: at }
                            : entry
                    ),
                });

                return true;
            })
        );

    return {
        checkUncertain,
        report: reports.report,
        assignmentStarted,
        inputsDelivered,
        recordUncertain,
        asAssignment,
        restartAll: restartPart(part).restartAll,
        repair: repairPart(part, reports).repair,
    };
};

export type Assignments = ReturnType<typeof assignmentsPart>;
