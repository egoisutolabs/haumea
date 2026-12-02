// The commands on a Ticket from outside an Eval: a Source binds, closes or reopens a Thread, the agent hands a message
// back, follows or drops a Thread, and a person stops the Ticket. Each is one transaction.
import { Effect } from "effect";
import {
    bind,
    followsDone,
    ownedByOther,
    threadClosed as threadClosedStep,
    unfinished,
} from "../../lifecycle/follows.ts";
import type { EnginePart } from "../part.ts";
import * as Membership from "../../membership.ts";
import { isOpen } from "../../models/ticket.ts";
import type { TicketWork } from "./work.ts";
import type { TicketOwnership } from "./ownership.ts";

/** The commands a Source uses to report its Thread's lifecycle. */
export const sourceThreadsPart = (part: EnginePart, work: TicketWork) => {
    const { store, command, apply } = part;
    const { join, end } = work;

    // A Source's commands (dsh `bindThread`, `threadClosed`).

    /** A Source binds a Thread to an open Ticket, such as its pull request: the Ticket takes part in it and follows it. */
    const bindThread = (ticketId: string, key: string, own: boolean) =>
        command(() =>
            Effect.gen(function* () {
                // A Thread that an open Ticket owns gets no second owner: this one follows it without owning it.
                const sole =
                    own &&
                    !ownedByOther(yield* store.openTickets, ticketId, key);

                const bound = yield* apply(
                    bind(yield* store.ticket(ticketId), key, sole)
                );

                if (bound === undefined) return false;

                yield* join(bound, [key]);

                return true;
            })
        );

    /**
     * A Source says a Thread closed, such as a merged pull request, at `at`. Each open Ticket that follows it records
     * the close, and ends with its outcome once it is done with its Threads, unless its work has not finished: that
     * work ends the Ticket once it reports `ready`.
     */
    const threadClosed = (
        key: string,
        outcome: "merged" | "closed",
        at: string
    ) =>
        command((after) =>
            Effect.gen(function* () {
                // The Thread keeps the close: a Ticket whose Eval still runs binds the Thread after this command,
                // and must learn that it closed already (`eval/accept.ts`).
                yield* part.updateThread(key, (thread) => ({
                    ...thread,
                    closed: { at, outcome },
                }));

                const open = yield* store.openTickets;

                for (const ticket of open) {
                    const closed = yield* apply(
                        threadClosedStep(ticket, key, outcome, at)
                    );

                    if (closed === undefined) continue;

                    const done = followsDone(closed);

                    if (done === undefined || unfinished(closed)) continue;

                    yield* end(
                        closed,
                        { by: "executor", outcome: "completed" },
                        `${key} ${done.outcome}`,
                        after
                    );
                }
            })
        );

    /** A Source says a closed Thread is open again: its close is no fact any more for a Ticket that binds it later. */
    const threadReopened = (key: string) =>
        command(() =>
            Effect.asVoid(
                part.updateThread(key, ({ closed: _was, ...thread }) => thread)
            )
        );

    return { bindThread, threadClosed, threadReopened };
};

/** Compose Source, agent and person commands on a Ticket. */
export const ticketCommandsPart = (
    part: EnginePart,
    ownership: TicketOwnership,
    work: TicketWork
) => {
    const { store, command, threadOf, saveMembership } = part;
    const { release } = ownership;
    const { followThread, end } = work;

    const { bindThread, threadClosed, threadReopened } = sourceThreadsPart(
        part,
        work
    );

    // The agent's commands (EngineCalls).

    const handback = (ticketId: string, triggerId: string, reason: string) =>
        command((after) => release(ticketId, triggerId, reason, after));

    /** A Ticket drops a Thread that an attach gave it, and hands back what it owns there. Not its first Thread. */
    const unrelated = (ticketId: string, key: string, reason: string) =>
        command((after) =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                if (ticket === undefined) return false;

                const step = Membership.leave(ticket, yield* threadOf(key));

                if (step === undefined) return false;

                yield* saveMembership(step);
                yield* Effect.forEach(
                    step.thread.triggerIds,
                    (id) => release(ticketId, id, reason, after),
                    { discard: true }
                );

                return true;
            })
        );

    /** A Ticket follows a related Thread for context, such as the Datadog monitor of its alert. */
    const follow = (ticketId: string, key: string) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                if (
                    ticket === undefined ||
                    !isOpen(ticket) ||
                    ticket.threads.includes(key)
                )
                    return false;

                yield* followThread(ticket, key);

                return true;
            })
        );

    /** A person stops a Ticket (dsh `stopTicket`). */
    const stop = (ticketId: string, reason: string) =>
        command((after) =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                if (ticket !== undefined && isOpen(ticket))
                    yield* end(
                        ticket,
                        { by: "person", outcome: "stopped" },
                        reason,
                        after
                    );
            })
        );

    return {
        bindThread,
        threadClosed,
        threadReopened,
        handback,
        unrelated,
        follow,
        stop,
    };
};
