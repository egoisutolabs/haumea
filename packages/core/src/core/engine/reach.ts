// The reach of a Trigger: it goes to the open Tickets on its Threads as an Input, or ends the wait of a Ticket that
// it confirms, in the caller's transaction. A Trigger that no Ticket takes goes to an Eval.
import { Effect } from "effect";
import { confirmationOf, waitConfirmed } from "../lifecycle/waiting.ts";
import * as Membership from "../membership.ts";
import { waitsForPerson } from "../lifecycle/restart.ts";
import { currentAssignment, isOpen, type Ticket } from "../models/ticket.ts";
import type { Trigger } from "../models/trigger.ts";
import type { PolicyConfig } from "../policy/config.ts";
import { reachOf } from "../policy/gate.ts";
import { triggerInput, type After, type EnginePart } from "./part.ts";
import type { Tickets } from "./tickets.ts";

export const reachPart = (part: EnginePart, tickets: Tickets) => {
    const { store, now } = part;

    /**
     * The open Tickets a Trigger reaches, each with whether every Thread it reaches it through is one the Ticket
     * follows only for context. An ended Ticket is not reached: an Eval may reopen it by an attach.
     */
    const reached = (trigger: Trigger) =>
        Effect.gen(function* () {
            const reach = new Map<string, boolean>();

            for (const key of trigger.threads) {
                const thread = yield* store.thread(key);

                for (const [id, role] of thread === undefined
                    ? []
                    : Membership.members(thread))
                    reach.set(
                        id,
                        (reach.get(id) ?? true) && role === "context"
                    );
            }

            const found = yield* Effect.forEach(
                Array.from(reach),
                ([id, contextOnly]) =>
                    Effect.map(store.ticket(id), (ticket) =>
                        ticket === undefined || !isOpen(ticket)
                            ? []
                            : [{ ticket, contextOnly }]
                    )
            );

            return found.flat();
        });

    /** A Trigger with a signal on the Thread a verifying Ticket waits on ends the wait, and takes no Eval. */
    const confirmWait = (
        ticket: Ticket,
        trigger: Trigger,
        signal: "recovered" | "failing",
        at: string,
        after: After
    ) =>
        Effect.gen(function* () {
            // The wait ends with its timer; the Ticket is saved without it.
            const released =
                (yield* part.apply(waitConfirmed(ticket))) ?? ticket;

            if (signal === "recovered")
                return yield* tickets.confirm(released, trigger, after);

            // The problem is back: the agent gets the event and goes on with the same Assignment.
            yield* tickets.addInput(released, triggerInput(trigger, at, false));
            // The Ticket owns the event as any request it takes, so its agent can hand it back.
            yield* tickets.own(trigger.id, [released.id]);
        });

    /**
     * A Trigger reaches the open Tickets on its Threads as an Input, and takes no Eval when a participant owns it.
     * A context message informs a Ticket and gives no ownership. The sender is checked first (`reachOf`): a person
     * or a bot that the Policy does not let steer a Ticket gives no request to its agent, and the Trigger goes to an
     * Eval, whose gate decides it. Answers whether the Trigger is taken.
     */
    const fanOut = (trigger: Trigger, policy: PolicyConfig, after: After) =>
        Effect.gen(function* () {
            const reach = reachOf(policy, trigger);

            if (reach === "none") return false;

            const owners: Array<string> = [];
            const at = yield* now;
            let confirmed = false;

            for (const { ticket, contextOnly } of yield* reached(trigger)) {
                const signal = confirmationOf(ticket, trigger);

                if (signal !== undefined && reach === "request") {
                    confirmed = true;
                    yield* confirmWait(ticket, trigger, signal, at, after);
                    continue;
                }

                const context = contextOnly || reach === "context";
                const assignment = currentAssignment(ticket);

                // A Ticket that asked a person, or failed, waits for a person: an event, a bot or a context
                // message does not start its agent again (dsh). It is kept, and goes with the person's answer.
                const hold =
                    (context || !trigger.actor.human) &&
                    assignment !== undefined &&
                    waitsForPerson(ticket, assignment);

                yield* tickets.addInput(
                    ticket,
                    triggerInput(trigger, at, context),
                    true,
                    hold
                );

                if (!context) owners.push(ticket.id);
            }

            if (owners.length > 0) yield* tickets.own(trigger.id, owners);

            return owners.length > 0 || confirmed;
        });

    return { fanOut };
};
