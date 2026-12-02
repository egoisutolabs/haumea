// Assignments (dsh `Assignments`): the Executor's facts about a Ticket's Assignments, and the record of external calls
// with unknown outcomes and a person's acknowledgement of them. The part also carries what the facts lead to, each in
// its own module: Reports (`reports.ts`), the restart rule (`restart.ts`) and the self-repair pass (`repair.ts`).
import { Effect } from "effect";
import { next } from "../lifecycle/step.ts";
import { current, isLive } from "../lifecycle/assignment.ts";
import * as Execution from "../lifecycle/execution.ts";
import type { EnginePart } from "./part.ts";
import { repairPart } from "./repair.ts";
import type { Replies } from "./replies.ts";
import { reportsPart } from "./reports.ts";
import { restartPart } from "./restart.ts";
import type { Tickets } from "./tickets.ts";
import { isOpen } from "../models/ticket.ts";

/**
 * What a person reads when a call's outcome is unknown. The host sends it itself, whatever the agent then
 * reports: an agent that goes on, or ends, without a word must not leave the question unseen.
 */
export const uncertainAttention = (tool: string, callId: string): string =>
    `A call of \`${tool}\` may or may not have taken effect: its answer was lost (call ${callId}). haumea does not call \`${tool}\` again for this work, and does not report the work as done, until this is settled. Check in the other system whether it happened, then say so on the Ticket: the dashboard's Work page, the Ticket, the call.`;

/** What the agent reads when a person settled a call whose outcome was unknown. */
const settledNote = (
    tool: string,
    callId: string,
    outcome: "done" | "not done" | undefined
): string => {
    const start = `A person checked the call ${callId} of ${tool}, whose outcome was unknown`;

    if (outcome === "done")
        return `${start}: it took effect. Do not call ${tool} again for the same thing; go on from there.`;

    return outcome === "not done"
        ? `${start}: it did not take effect. Call ${tool} again if you still need it.`
        : `${start}, and settled it without saying what they found. Ask before you call ${tool} again for the same thing.`;
};

/** Commands for uncertain calls; each keeps its read and write in one transaction. */
export const uncertainCallsPart = (
    part: EnginePart,
    tickets: Tickets,
    replies: Replies
) => {
    const { store, now, command, apply } = part;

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

                // The person hears of each such call from the host, in the same transaction as its record: the
                // message's id is the call's, so a record made again after a crash sends nothing twice.
                for (const call of added)
                    yield* replies.speak(
                        ticket,
                        "attention",
                        uncertainAttention(call.tool, call.callId),
                        `uncertain:${call.callId}`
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

    /**
     * A call with an unknown outcome is settled: its tool's lookup answered (no `found`), or a person checked the
     * system (`found`: `done`, `not done`, or `checked` when they do not say). The call stops asking for
     * attention and no longer holds back its tool; its record stays. The agent of an open Ticket is told what a
     * person found, so that it does not do again what already happened.
     */
    const checkUncertain = (
        ticketId: string,
        callId: string,
        found?: "done" | "not done" | "checked"
    ) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                const settled = (ticket?.uncertain ?? []).find(
                    (entry) =>
                        entry.callId === callId && entry.checkedAt === undefined
                );

                if (ticket === undefined || settled === undefined) return false;

                const at = yield* now;
                const outcome = found === "checked" ? undefined : found;

                // A Ticket that ended keeps its record too, so this is a plain save, not a lifecycle step.
                const saved = {
                    ...ticket,
                    uncertain: (ticket.uncertain ?? []).map((entry) => {
                        if (entry.callId !== callId) return entry;

                        const checked = { ...entry, checkedAt: at };

                        return outcome === undefined
                            ? checked
                            : { ...checked, outcome };
                    }),
                };

                yield* store.saveTicket(saved);

                if (found !== undefined && isOpen(saved))
                    yield* tickets.addInput(saved, {
                        id: `note:settled:${ticketId}:${callId}`,
                        kind: "note",
                        at,
                        text: settledNote(settled.tool, callId, outcome),
                    });

                return true;
            })
        );

    return { recordUncertain, checkUncertain };
};

/** Compose Assignment commands and their Reports, recovery and uncertain calls. */
export const assignmentsPart = (
    part: EnginePart,
    tickets: Tickets,
    replies: Replies
) => {
    const { store, now, command, apply } = part;
    const reports = reportsPart(part, tickets, replies);

    const { recordUncertain, checkUncertain } = uncertainCallsPart(
        part,
        tickets,
        replies
    );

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

/** The commands and passes owned by Assignments. */
export type Assignments = ReturnType<typeof assignmentsPart>;
