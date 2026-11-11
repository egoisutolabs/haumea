// People (dsh `EngineForPeople` and the main Session's ticket actions): what an operator does outside a conversation.
// Each action is one transaction; none grants authority: a retry runs under the same Mandate, a note is information.
import { Effect } from "effect";
import { RETRY_NOTE, waitsForPerson } from "../lifecycle/restart.ts";
import * as Lifecycle from "../lifecycle/ticket.ts";
import * as Membership from "../membership.ts";
import { currentAssignment, isOpen } from "../models/ticket.ts";
import type { EnginePart } from "./part.ts";
import { notesPart } from "./notes.ts";
import type { Tickets } from "./tickets.ts";

export { STATUS_REQUEST } from "./notes.ts";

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
