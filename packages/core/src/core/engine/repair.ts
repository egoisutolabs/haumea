// The self-repair pass: work on an open Ticket that no record owns any more is queued again, at most a few times per
// kind; after that the host reports the Ticket `blocked`. A finding repairs only when two passes in a row see it.
import { Effect } from "effect";
import { current, isLive } from "../lifecycle/assignment.ts";
import {
    exhausted,
    findingOf as findingIn,
    withRepair,
    type RepairKind,
} from "../lifecycle/restart.ts";
import { next, Work } from "../lifecycle/step.ts";
import * as Lifecycle from "../lifecycle/ticket.ts";
import { currentAssignment, type Ticket } from "../models/ticket.ts";
import type { EnginePart } from "./part.ts";
import type { Reports } from "./reports.ts";

/** The Report of a Ticket that the self-repair pass could not keep running. */
const REPAIR_BLOCKED =
    "haumea could not keep this work running, and stopped trying. Write in this conversation to try again.";

export const repairPart = (part: EnginePart, reports: Reports) => {
    const { store, executor, now, command, apply } = part;
    const { recordReport } = reports;

    /** What no record owns on an open Ticket, if anything, with the Assignment it is about. */
    const findingOf = (ticket: Ticket) =>
        Effect.gen(function* () {
            const assignment = currentAssignment(ticket);

            if (assignment === undefined) return undefined;

            const kind = findingIn(
                ticket,
                yield* executor.holds(ticket.id, assignment.id)
            );

            return kind === undefined ? undefined : { kind, assignment };
        });

    /**
     * Repair one finding, or answer `exhausted` when its kind was repaired too often since the latest Report. The
     * finding is found again in this transaction: one that changed since the pass saw it is `gone`.
     */
    const repairOne = (
        ticketId: string,
        kind: RepairKind,
        assignmentId: string
    ) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                if (
                    ticket === undefined ||
                    !isLive(current(ticket, assignmentId, "live"))
                )
                    return "gone" as const;

                const found = yield* findingOf(ticket);

                if (
                    found === undefined ||
                    found.kind !== kind ||
                    found.assignment.id !== assignmentId
                )
                    return "gone" as const;

                if (exhausted(ticket, kind)) return "exhausted" as const;

                const at = yield* now;
                const recorded = withRepair(ticket, kind, assignmentId, at);

                yield* Effect.logWarning("self-repair", {
                    ticket: ticketId,
                    kind,
                    assignment: assignmentId,
                });

                if (kind === "launch")
                    yield* apply(
                        next(recorded, [
                            Work.Start({ assignment: found.assignment }),
                        ])
                    );
                else if (kind === "delivery")
                    yield* apply(
                        next(recorded, [
                            Work.Deliver({ assignment: found.assignment }),
                        ])
                    );
                else
                    yield* apply(
                        Lifecycle.replace(recorded, assignmentId, "stalled", at)
                    );

                return "repaired" as const;
            })
        );

    // The findings of the last pass. A finding repairs only when the next pass finds it again.
    let suspects = new Map<string, string>();

    /** The self-repair pass: find work that no record owns any more, and queue it again. */
    const repair = Effect.gen(function* () {
        const open = yield* store.openTickets;
        const found = new Map<string, string>();

        for (const ticket of open) {
            const finding = yield* findingOf(ticket);

            if (finding === undefined) continue;

            const key = `${finding.kind}:${finding.assignment.id}`;

            if (suspects.get(ticket.id) !== key) {
                found.set(ticket.id, key);
                continue;
            }

            const outcome = yield* repairOne(
                ticket.id,
                finding.kind,
                finding.assignment.id
            );

            // The host's Report: the Assignment may never have started.
            if (outcome === "exhausted")
                yield* recordReport(
                    ticket.id,
                    finding.assignment.id,
                    { state: "blocked", text: REPAIR_BLOCKED },
                    "live"
                );
        }

        suspects = found;
    });

    return { repair };
};
