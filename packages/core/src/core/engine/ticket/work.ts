// The changes of one Ticket that the other parts build on: an Input, a resume, its membership of Threads, and its
// end with what the end lets go. Each runs in the caller's transaction.
import { Effect } from "effect";
import * as Execution from "../../lifecycle/execution.ts";
import * as Lifecycle from "../../lifecycle/ticket.ts";
import * as Membership from "../../membership.ts";
import type { Ticket, TicketInput } from "../../models/ticket.ts";
import { cancelOfTicket } from "../../schedule-timers.ts";
import type { After, EnginePart } from "../part.ts";
import type { TicketOwnership } from "./ownership.ts";

/** How a Ticket ends. */
export type TicketEnd = Pick<NonNullable<Ticket["ended"]>, "by" | "outcome">;

export const ticketWorkPart = (
    part: EnginePart,
    ownership: TicketOwnership
) => {
    const { now, apply, updateThread, threadOf, saveMembership, timers } = part;
    const { letGo, resolve } = ownership;

    /**
     * Add an Input to a Ticket one time, and queue its delivery to the current Assignment (dsh `addInput`). A
     * pending Assignment gets it at its launch. `notify: false` is for a caller that queues the launch itself.
     */
    const addInput = (
        ticket: Ticket,
        input: TicketInput,
        notify = true,
        hold = false
    ) =>
        Effect.map(
            apply(Execution.addInput(ticket, input, notify, hold)),
            (saved) => saved ?? ticket
        );

    /** Resume an ended Ticket under its unchanged Mandate, with a new Assignment (dsh `wake`). */
    const resume = (ticket: Ticket, input: TicketInput) =>
        Effect.gen(function* () {
            const resumed = yield* apply(
                Lifecycle.resume(ticket, input, yield* now)
            );

            return resumed ?? ticket;
        });

    /** The Ticket follows a Thread for context only, unless it is on it already (dsh `followForContext`). */
    const followThread = (ticket: Ticket, key: string) =>
        Effect.gen(function* () {
            const step = Membership.follow(ticket, yield* threadOf(key));

            if (step === undefined) return ticket;

            yield* saveMembership(step);

            return step.ticket;
        });

    /** The Ticket takes part in `keys`: an attach, or an ended Ticket that reopens on its first Thread too. */
    const join = (ticket: Ticket, keys: ReadonlyArray<string>) =>
        Effect.gen(function* () {
            let joined = ticket;

            for (const key of keys) {
                const step = Membership.join(joined, yield* threadOf(key));

                yield* saveMembership(step);
                joined = step.ticket;
            }

            return joined;
        });

    /** End a Ticket, its running Assignments, and what it owns but never read, in the caller's transaction. */
    const end = (
        ticket: Ticket,
        how: TicketEnd,
        reason: string,
        after: After
    ) =>
        Effect.gen(function* () {
            // Ownership first: it reads the Inputs that the end clears.
            const lettingGo = yield* letGo(ticket, after);
            const at = yield* now;

            yield* resolve(ticket, how.outcome, lettingGo, at);

            const ending = yield* apply(Lifecycle.end(ticket, how, reason, at));

            // A person's stop ends what the work scheduled too: its chat schedules make no more requests in a
            // person's name. An end of any other kind keeps them: a schedule outlives the work that set it up.
            if (ending !== undefined && how.by === "person") {
                const cancelled = yield* cancelOfTicket(timers, ticket.id);

                if (cancelled.length > 0)
                    yield* Effect.logInfo("schedules cancelled by a stop", {
                        ticket: ticket.id,
                        schedules: cancelled,
                    });
            }

            // Its Threads no longer reach it; each remembers it for an Eval that may reopen it.
            if (ending !== undefined)
                yield* Effect.forEach(
                    ending.threads,
                    (key) =>
                        updateThread(key, (thread) =>
                            Membership.ended(ending.id, thread)
                        ),
                    { discard: true }
                );
        });

    return { addInput, resume, followThread, join, end };
};

export type TicketWork = ReturnType<typeof ticketWorkPart>;
