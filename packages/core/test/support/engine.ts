// The Engine as tests call it: `report` reports for the Ticket's current Assignment, as its running agent would.
import { Effect } from "effect";
import type { Engine } from "../../src/core/engine.ts";
import { currentAssignment } from "../../src/core/models/ticket.ts";
import type { ReportInput, Store } from "../../src/core/ports.ts";

export const testEngine = (
    engine: Engine["Service"],
    store: Store["Service"]
) => ({
    ...engine,
    /** A Report as a given Assignment makes it, current or not. */
    reportAs: engine.report,
    report: (ticketId: string, report: ReportInput) =>
        Effect.gen(function* () {
            const ticket = yield* store.ticket(ticketId);

            const assignment =
                ticket === undefined ? undefined : currentAssignment(ticket);

            // A running agent's launch ended first: only a started Assignment reports.
            if (assignment?.state === "pending")
                yield* engine.assignmentStarted(ticketId, assignment.id);

            return yield* engine.report(ticketId, assignment?.id ?? "", report);
        }),
});
