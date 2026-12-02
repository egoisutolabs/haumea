// Reports: a Report of the current Assignment with what it causes, in one transaction: its messages in the Ticket's
// conversations, the orchestrator's notice, and the wait or the end of the Ticket. When a `ready` result keeps the
// Ticket open, a line tells the person why.
import { Effect } from "effect";
import { followsDone } from "../lifecycle/follows.ts";
import {
    unsettledCalls,
    type Ticket,
    type UncertainCall,
} from "../models/ticket.ts";
import type { Need } from "../lifecycle/assignment.ts";
import { record } from "../lifecycle/report.ts";
import { references } from "../models/report.ts";
import type { ReportInput } from "../ports.ts";
import type { EnginePart } from "./part.ts";
import { SPOKEN, type Replies } from "./replies.ts";
import type { Tickets } from "./tickets.ts";

/** What a `ready` result keeps open, and the line that tells the person: verify, then the Threads it follows, then watches. */
export const kept = (ticket: Ticket) => {
    const verify = ticket.reports.at(-1)?.verify;
    const watches = ticket.watches ?? [];

    const open = (ticket.follows ?? []).filter(
        (follow) => follow.closed === undefined
    );

    if (verify !== undefined)
        return `I wait up to ${verify.minutes} minutes for ${verify.thread} to confirm it.`;

    if (open.length > 0 && followsDone(ticket) === undefined)
        return `The work ends when ${open.map((follow) => follow.thread).join(", ")} ${open.length === 1 ? "closes" : "close"}.`;

    if (watches.length > 0)
        return `I keep watching: ${watches.map((entry) => `${entry.note} (until ${entry.deadline})`).join("; ")}. The result comes to me.`;

    return undefined;
};

/** The effect kind that gives the orchestrator a fact, such as how a Ticket ended. Its payload is the text. */
export const NOTICE = "notice";

/**
 * The answer to a Report: recorded, refused because its Assignment no longer runs the Ticket (`stale`), or a
 * `ready` refused because the Ticket has a call whose outcome is unknown and that nobody settled (`unsettled`,
 * with the calls).
 */
export type ReportOutcome =
    | "recorded"
    | "stale"
    | { readonly unsettled: ReadonlyArray<UncertainCall> };

export const reportsPart = (
    part: EnginePart,
    tickets: Tickets,
    replies: Replies
) => {
    const { store, effects, now, command, apply } = part;

    /**
     * A Report of the current Assignment, its messages, its notice and the end it causes, in one transaction. The
     * worker reports from a running Assignment; the host's own Report (self-repair) also from a pending one.
     */
    const recordReport = (
        ticketId: string,
        assignmentId: string,
        input: ReportInput,
        need: Need
    ) =>
        command((after) =>
            Effect.gen(function* () {
                const at = yield* now;

                // Any later Report ends the wait of an earlier result.
                const updated = yield* apply(
                    record(
                        yield* store.ticket(ticketId),
                        assignmentId,
                        input,
                        at,
                        need
                    )
                );

                if (updated === undefined) return "stale" as const;

                const key = `report${updated.reports.length}`;

                if (SPOKEN.has(input.state)) yield* replies.spoke(ticketId);

                // The orchestrator remembers how each Ticket ended, or why it waits for a person.
                if (input.state !== "progress" && input.state !== "waiting")
                    yield* effects.enqueue(
                        NOTICE,
                        `${ticketId}:${key}`,
                        `Ticket ${ticketId} reported ${input.state}: ${input.text.slice(0, 600)}`
                    );

                if (input.state === "ready") {
                    const verify = updated.reports.at(-1)?.verify;
                    const line = kept(updated);

                    // A person sees what the result does not rest on next to it, and what it rests on at the end,
                    // as numbered references that the text cites.
                    const parts = [
                        input.text,
                        input.unchecked === undefined
                            ? undefined
                            : `Not checked: ${input.unchecked}`,
                        line,
                        references(input.evidence ?? []),
                    ];

                    yield* replies.speak(
                        updated,
                        "result",
                        parts.filter((part) => part !== undefined).join("\n\n"),
                        key
                    );

                    // A Ticket that waits for a confirmation, for a Thread it follows to close, or for a watch does
                    // not end: what it waits for must reach it.
                    if (verify !== undefined)
                        yield* tickets.startWait(
                            updated,
                            assignmentId,
                            at,
                            verify
                        );
                    else if (line === undefined)
                        yield* tickets.end(
                            updated,
                            { by: "executor", outcome: "completed" },
                            "ready",
                            after
                        );
                } else if (input.state === "dropped") {
                    yield* tickets.end(
                        updated,
                        { by: "executor", outcome: "dropped" },
                        "dropped",
                        after
                    );
                } else if (
                    input.state === "blocked" ||
                    input.state === "failed"
                ) {
                    yield* replies.speak(updated, "attention", input.text, key);
                }

                return "recorded" as const;
            })
        );

    /**
     * The worker's Report. A `ready` is refused while the Ticket has a call with an unknown outcome that nobody
     * settled: work is not known to be done while a write of it may or may not have happened, so the Ticket
     * cannot end as completed over it. The worker reports `blocked`, and a person settles the call.
     */
    const report = (
        ticketId: string,
        assignmentId: string,
        input: ReportInput
    ): Effect.Effect<ReportOutcome> =>
        Effect.gen(function* () {
            if (input.state === "ready") {
                const unsettled = unsettledCalls(yield* store.ticket(ticketId));

                if (unsettled.length > 0) return { unsettled };
            }

            return yield* recordReport(
                ticketId,
                assignmentId,
                input,
                "running"
            );
        });

    return { recordReport, report };
};

export type Reports = ReturnType<typeof reportsPart>;
