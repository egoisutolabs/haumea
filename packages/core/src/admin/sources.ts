// The raw results behind a Ticket's evidence, for the dashboard: a person opens a numbered reference and reads what
// the tool gave, not only what the agent quoted from it.
import { Effect } from "effect";
import type { Journal } from "../agent/journal.ts";
import { bounded } from "../agent/tool.ts";
import type { Ticket } from "../core/models/ticket.ts";

/** The most characters of one raw result that the dashboard gets. */
export const SOURCE_CHARS = 20_000;

/** One cited call as the Journal holds it. */
export interface CitedSource {
    readonly tool: string;
    readonly args: string;
    readonly text: string;
    readonly failed: boolean;
}

/** The calls that the Reports of the Ticket cite, by call id. A call of another Ticket is left out. */
export const citedSources = (
    journal: Journal["Service"],
    ticket: Pick<Ticket, "id" | "reports">
) =>
    Effect.gen(function* () {
        const ids = new Set(
            ticket.reports.flatMap((report) =>
                (report.evidence ?? []).map((entry) => entry.callId)
            )
        );

        const found: Record<string, CitedSource> = {};

        for (const id of ids) {
            const intent = yield* journal.intent(id);
            const outcome = yield* journal.outcome(id);

            if (intent?.ticketId !== ticket.id || outcome === undefined)
                continue;

            found[id] = {
                tool: intent.tool,
                args: JSON.stringify(intent.args),
                text: bounded(outcome.text, SOURCE_CHARS),
                failed: outcome.isError,
            };
        }

        return found;
    });
