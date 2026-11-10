// The handlers that do the queued execution work with the agent runtime, after the commit: launch, delivery and halt.
import { Context, Effect, Layer } from "effect";
import { Engine, type EngineForExecutor } from "../core/engine.ts";
import type { EffectHandler } from "../core/effects.ts";
import { handlers } from "../core/handlers.ts";
import { current, isLive } from "../core/lifecycle/assignment.ts";
import { Store } from "../core/ports.ts";
import { deliveryHandler } from "./delivery.ts";
import { DELIVERY, HALT, LAUNCH, target } from "./execution-target.ts";
import { AgentRuntime } from "./runtime.ts";

/** The handlers of the execution effects, for `runEffects`. */
export class ExecutionEffects extends Context.Service<
    ExecutionEffects,
    ReadonlyMap<string, EffectHandler>
>()("haumea/ExecutionEffects") {
    static readonly layer = Layer.effect(
        ExecutionEffects,
        Effect.gen(function* () {
            const engine: EngineForExecutor = yield* Engine;
            const runtime = yield* AgentRuntime;
            const store = yield* Store;

            // A launch of an Assignment that is no longer current does nothing: a replacement owns the Ticket.
            const launch: EffectHandler = {
                run: (payload) =>
                    Effect.gen(function* () {
                        const { ticketId, assignmentId } =
                            yield* target(payload);

                        const found = current(
                            yield* store.ticket(ticketId),
                            assignmentId,
                            "live"
                        );

                        if (!isLive(found)) return;

                        const { ticket, assignment } = found;

                        const uncertain = yield* runtime.launch(
                            ticket,
                            assignment
                        );

                        // An unknown outcome stays on the Ticket, for a person to check (invariant 5).
                        if (uncertain.length > 0)
                            yield* engine.recordUncertain(ticketId, uncertain);

                        yield* engine.assignmentStarted(ticketId, assignmentId);
                    }),
                limit: 4,
            };

            const delivery = deliveryHandler(engine, runtime, store);

            const halt: EffectHandler = {
                run: (payload) =>
                    Effect.gen(function* () {
                        const { ticketId, assignmentId } =
                            yield* target(payload);

                        // A stop does not prove the cut call had no effect: it stays on the Ticket as unknown.
                        yield* runtime.halt(ticketId, assignmentId, (cut) =>
                            engine.recordUncertain(ticketId, cut)
                        );
                    }),
                limit: 8,
            };

            return new Map([
                [LAUNCH, launch],
                [DELIVERY, delivery],
                [HALT, halt],
            ]);
        })
    );
}

/** The handlers of the execution effects: launch, delivery and halt. */
export const executionHandlers = Effect.gen(function* () {
    const effects = yield* ExecutionEffects;

    return handlers({ effects: Object.fromEntries(effects) });
});
