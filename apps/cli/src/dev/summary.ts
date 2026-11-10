// What the harness reads of the session: the Reports a person can use, and the summary it prints on quit.
import { Effect } from "effect";
import { Journal } from "@haumea/core/agent/journal.ts";
import type { Ticket } from "@haumea/core/core/models/ticket.ts";
import { Store } from "@haumea/core/core/ports.ts";
import { THREAD } from "./terminal.ts";

/** The Reports that a person can use (not `progress`), over every Ticket. */
export const spokenReports = Effect.gen(function* () {
    const tickets = yield* (yield* Store).tickets;

    return tickets.reduce(
        (count, ticket) =>
            count +
            ticket.reports.filter((entry) => entry.state !== "progress").length,
        0
    );
});

/** The evidence of a Ticket's `ready` Reports: each cited call, and the tool the Journal knows it by. */
const evidenceLines = (ticket: Ticket) =>
    Effect.gen(function* () {
        const journal = yield* Journal;
        const lines: Array<string> = [];

        for (const report of ticket.reports) {
            for (const entry of report.evidence ?? []) {
                const intent = yield* journal.intent(entry.callId);
                // A call a script made: `<ticket>/<outer call>:<n>`; the outer call's intent says which script.
                const outer = /^[^/]+\/(.+):\d+$/.exec(entry.callId)?.[1];

                const via =
                    outer === undefined
                        ? undefined
                        : yield* journal.intent(outer);

                lines.push(
                    `    evidence ${entry.callId} (${intent?.tool ?? "in the transcript"}${via === undefined ? "" : `, via ${via.tool}`}): ${entry.claim}${entry.quote === undefined ? "" : ` "${entry.quote}"`}`
                );
            }
        }

        return lines;
    });

/** On quit: each Ticket of the session, and each Decision on the terminal Thread, for a person to check. */
export const summary = Effect.gen(function* () {
    const store = yield* Store;
    const tickets = yield* store.tickets;

    const lines = [
        "",
        "Tickets:",
        ...(yield* Effect.forEach(tickets, (ticket) =>
            Effect.map(evidenceLines(ticket), (evidence) => [
                `  ${ticket.id} "${ticket.title}" assignments=${(ticket.assignments ?? []).length} ${ticket.ended === undefined ? "open" : `ended ${ticket.ended.outcome}`} reports=${ticket.reports.map((entry) => entry.state).join(",")}`,
                ...evidence,
            ])
        )).flat(),
        "Decisions:",
        ...(yield* store.decisions(THREAD)).map(
            (decision) =>
                `  ${decision.triggerId} ${decision.kind}${decision.ticketId === undefined ? "" : ` ${decision.ticketId}`}: ${decision.reason}`
        ),
    ];

    yield* Effect.sync(() => console.log(lines.join("\n")));
});
