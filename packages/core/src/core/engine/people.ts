// People (dsh `EngineForPeople` and the main Session's ticket actions): what an operator does outside a conversation,
// and the notes a Ticket gets from there: a Policy change, a person's status request, a person's fact. Each action is
// one transaction; none grants authority: a retry runs under the same Mandate, a note is information for the worker.
import { Effect } from "effect";
import { currentAssignment, isOpen, type Ticket } from "../models/ticket.ts";
import { RETRY_NOTE, waitsForPerson } from "../lifecycle/restart.ts";
import * as Lifecycle from "../lifecycle/ticket.ts";
import * as Membership from "../membership.ts";
import type { EnginePart } from "./part.ts";
import type { Tickets } from "./tickets.ts";

/** The note a status request gives the worker (dsh `STATUS_REQUEST`). */
export const STATUS_REQUEST =
    "A person asks for the status of this Ticket. Report it with haumea_report (waiting, with where the work stands). This is a status request only: do not resume the work or act on any system.";

export const notesPart = (part: EnginePart, tickets: Tickets) => {
    const { store, now, command } = part;

    /** When a Ticket was accepted: the time of its first Assignment. */
    const accepted = (ticket: Ticket): string =>
        ticket.assignments?.[0]?.createdAt ?? "";

    /** The Policy changed: each open Ticket accepted under another version gets a note, oldest first (dsh `policyChanged`). */
    const policyChanged = (from: string, to: string) =>
        command(() =>
            Effect.gen(function* () {
                const at = yield* now;

                const open = (yield* store.openTickets)
                    .filter((ticket) => ticket.mandate.policyVersion !== to)
                    // In the order they were accepted (dsh), not by id.
                    .sort((left, right) =>
                        accepted(left).localeCompare(accepted(right))
                    );

                // One note for each Ticket and version: the dashboard's save and the runtime's watch of a save
                // from the command line can both tell of one change.
                for (const ticket of open)
                    yield* tickets.addInput(ticket, {
                        id: `note:policy:${ticket.id}:${to}`,
                        kind: "note",
                        at,
                        text: `The Policy changed (${from} → ${to}). Check that the rules this Ticket was accepted under still hold before you act on a system.`,
                    });
            })
        );

    /** Ask a waiting worker where the work stands (dsh `requestStatus`). Answers `false` unless it waits. */
    const requestStatus = (ticketId: string) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                const assignment =
                    ticket === undefined
                        ? undefined
                        : currentAssignment(ticket);

                if (
                    ticket === undefined ||
                    !isOpen(ticket) ||
                    assignment?.state !== "running" ||
                    assignment.report?.state !== "waiting"
                )
                    return false;

                const at = yield* now;

                yield* tickets.addInput(ticket, {
                    id: `note:status:${ticketId}:${at}`,
                    kind: "note",
                    at,
                    text: STATUS_REQUEST,
                });

                return true;
            })
        );

    /** Give an open Ticket a fact as a note (dsh `note`). It grants nothing. Answers `false` for an ended Ticket. */
    const note = (ticketId: string, text: string) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                if (ticket === undefined || !isOpen(ticket)) return false;

                const at = yield* now;

                yield* tickets.addInput(ticket, {
                    id: `note:person:${ticketId}:${at}`,
                    kind: "note",
                    at,
                    text: `A person notes: ${text}`,
                });

                return true;
            })
        );

    return { policyChanged, requestStatus, note };
};

export const peoplePart = (part: EnginePart, tickets: Tickets) => {
    const {
        store,
        now,
        command,
        apply,
        threadOf,
        saveMembership,
        queueForEval,
    } = part;

    /**
     * Try a Ticket again (dsh `retryTicket`): its Assignment that is `blocked` or `failed` ends, and a new one under the
     * same Mandate gets a note and the Inputs that waited. Answers `false` for a Ticket that is not in that state.
     */
    const retry = (ticketId: string) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                const assignment =
                    ticket === undefined
                        ? undefined
                        : currentAssignment(ticket);

                if (
                    ticket === undefined ||
                    assignment === undefined ||
                    !isOpen(ticket) ||
                    !waitsForPerson(ticket, assignment)
                )
                    return false;

                const replaced = yield* apply(
                    Lifecycle.replace(
                        ticket,
                        assignment.id,
                        "retried",
                        yield* now,
                        RETRY_NOTE
                    )
                );

                return replaced !== undefined;
            })
        );

    /** Queue a stored Trigger for a fresh Eval (dsh `reevaluate`). Answers `false` for an unknown Trigger. */
    const reevaluate = (triggerId: string) =>
        command((after) =>
            Effect.gen(function* () {
                const trigger = yield* store.trigger(triggerId);

                if (trigger === undefined) return false;

                // An Eval that holds the message now decides it (dsh): a second one beside it is not queued.
                const thread = yield* store.thread(trigger.threads[0]);

                if ((thread?.evaluating ?? []).includes(triggerId))
                    return false;

                yield* queueForEval(trigger, after);

                return true;
            })
        );

    /** Hide an `unavailable` Decision from the overview (dsh `dismiss`). Answers `false` for any other Decision. */
    const dismiss = (decisionId: string) =>
        command(() =>
            Effect.gen(function* () {
                // A Decision's id is `d-<trigger id>`; its Thread is the Trigger's primary one.
                const trigger = yield* store.trigger(
                    decisionId.replace(/^d-/, "")
                );

                if (trigger === undefined) return false;

                const decision = (yield* store.decisions(
                    trigger.threads[0]
                )).find((entry) => entry.id === decisionId);

                if (decision === undefined || decision.kind !== "unavailable")
                    return false;

                yield* store.saveDecision({ ...decision, dismissed: true });

                return true;
            })
        );

    /**
     * Every Ticket leaves a Thread (dsh `unsubscribe`): its messages reach none of them, and a Ticket that followed it
     * follows it no more. A Ticket keeps the Thread it opened on. Answers whether any Ticket left.
     */
    const unsubscribe = (key: string) =>
        command(() =>
            Effect.gen(function* () {
                const thread = yield* threadOf(key);
                let left = false;

                for (const [id] of Membership.members(thread)) {
                    const ticket = yield* store.ticket(id);

                    if (ticket === undefined) continue;

                    const step = Membership.unsubscribed(
                        ticket,
                        yield* threadOf(key)
                    );

                    if (step === undefined) continue;

                    yield* saveMembership(step);
                    left = true;
                }

                return left;
            })
        );

    return {
        retry,
        reevaluate,
        dismiss,
        unsubscribe,
        ...notesPart(part, tickets),
    };
};

export type People = ReturnType<typeof peoplePart>;
