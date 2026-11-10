// The delivery effect: hand a Ticket's undelivered Inputs to the session of its running Assignment.
import { Effect } from "effect";
import { EffectFailed, Later, type EffectHandler } from "../core/effects.ts";
import type { EngineForExecutor } from "../core/engine.ts";
import { current, isLive } from "../core/lifecycle/assignment.ts";
import { currentAssignment, type TicketInput } from "../core/models/ticket.ts";
import type { Input, Store } from "../core/ports.ts";
import { target } from "./execution-target.ts";
import type { AgentRuntime } from "./runtime.ts";

// The Input as the agent reads it: a Trigger's text and sender, or a note of the host.
const inputOf = (store: Store["Service"], input: TicketInput) =>
    Effect.gen(function* () {
        if (input.kind === "note") {
            return {
                id: input.id,
                text: input.text ?? "",
                from: "haumea",
                human: false,
            } satisfies Input;
        }

        const trigger = yield* store.trigger(input.id);

        const given: Input = {
            id: input.id,
            text: trigger?.text ?? "",
            from: trigger?.actor.name ?? trigger?.actor.id ?? "unknown",
            human: trigger?.actor.human ?? false,
        };

        // A context message keeps its mark, so the agent reads it as information.
        if (input.context === true) return { ...given, context: true };

        return given;
    });

// The Inputs go to the session's Journal first, then the Engine records them as delivered, and only then
// can the agent take them. A crash between the first two delivers again; the session keeps each Input
// one time. After the record, a restart finds the Assignment overtaken and replaces it.
export const deliveryHandler = (
    engine: EngineForExecutor,
    runtime: AgentRuntime["Service"],
    store: Store["Service"]
): EffectHandler => ({
    run: (payload) =>
        Effect.gen(function* () {
            const { ticketId } = yield* target(payload);
            // A delivery goes to whichever Assignment is current; it waits until that one runs.
            const stored = yield* store.ticket(ticketId);

            const found = current(
                stored,
                stored === undefined
                    ? ""
                    : (currentAssignment(stored)?.id ?? ""),
                "running"
            );

            if (!isLive(found)) {
                if (found.reason !== "not-started") return;

                return yield* new Later({
                    reason: "The Assignment is not launched yet.",
                });
            }

            const { ticket, assignment } = found;

            const ids = ticket.undelivered ?? [];

            const inputs = yield* Effect.forEach(
                (ticket.inputs ?? []).filter((input) => ids.includes(input.id)),
                (input) => inputOf(store, input)
            );

            if (inputs.length === 0) return;

            const held = engine.inputsDelivered(
                ticketId,
                assignment.id,
                inputs.map((input) => input.id)
            );

            if (
                !(yield* runtime.deliver(ticket, assignment.id, inputs, held))
            ) {
                return yield* new EffectFailed({
                    message: `The session of ${ticketId} runs another Assignment.`,
                });
            }
        }),
    limit: 8,
    retry: ["2 seconds", "1 minute"],
});
