// The restart rule: after a start of the host, each open Ticket's current Assignment is launched again, gets its
// Inputs again, or is replaced. Each Ticket has its own transaction.
import { Effect } from "effect";
import { restartCase } from "../lifecycle/restart.ts";
import { next, Work } from "../lifecycle/step.ts";
import * as Lifecycle from "../lifecycle/ticket.ts";
import { currentAssignment } from "../models/ticket.ts";
import type { EnginePart } from "./part.ts";

export const restartPart = (part: EnginePart) => {
    const { store, now, command, apply } = part;

    /**
     * The restart rule of an open Ticket (dsh `interrupted`, `lifecycle/restart.ts`). The Ticket is read in the
     * transaction that acts on it, so a Ticket that ended meanwhile is left alone (invariant 4).
     */
    const restartRule = (ticketId: string) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                const assignment =
                    ticket === undefined
                        ? undefined
                        : currentAssignment(ticket);

                if (ticket === undefined || assignment === undefined) return;

                const decided = restartCase(ticket);

                if (decided === "launch")
                    yield* apply(next(ticket, [Work.Start({ assignment })]));
                else if (decided === "deliver")
                    yield* apply(next(ticket, [Work.Deliver({ assignment })]));
                else if (decided === "replace")
                    yield* apply(
                        Lifecycle.replace(
                            ticket,
                            assignment.id,
                            "host restarted",
                            yield* now
                        )
                    );
            })
        );

    /** After a restart: each open Ticket by the restart rule, oldest first, each in its own transaction. */
    const restartAll = Effect.gen(function* () {
        const open = yield* store.openTickets;

        yield* Effect.forEach(open, (ticket) => restartRule(ticket.id), {
            discard: true,
        });
    });

    return { restartAll };
};
