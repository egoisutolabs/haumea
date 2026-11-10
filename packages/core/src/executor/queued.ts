// The Executor port as durable effects (dsh: "the Engine calls it inside its commands, so each method only queues
// work"), and the handlers that do that work with the agent runtime after the commit.
import { Effect, Layer } from "effect";
import { Journal } from "../agent/journal.ts";
import { EffectQueue } from "../core/effects.ts";
import { Executor } from "../core/ports.ts";
import { Activities } from "./activity.ts";
import { DELIVERY, encode, HALT, LAUNCH } from "./execution-target.ts";

export { DELIVERY, HALT, LAUNCH } from "./execution-target.ts";

export { ExecutionEffects, executionHandlers } from "./execution-effects.ts";

/** The Executor port: each method stores an effect, in the caller's transaction. */
export const QueuedExecutor = Layer.effect(
    Executor,
    Effect.gen(function* () {
        const effects = yield* EffectQueue;
        const journal = yield* Journal;
        const activities = yield* Activities;

        return {
            start: (ticket, assignment) =>
                encode(ticket.id, assignment.id).pipe(
                    Effect.flatMap((payload) =>
                        effects.enqueue(LAUNCH, assignment.id, payload)
                    )
                ),
            deliver: (ticket, assignment) =>
                encode(ticket.id, assignment.id).pipe(
                    Effect.flatMap((payload) =>
                        effects.enqueue(DELIVERY, ticket.id, payload)
                    )
                ),
            stop: (ticket, assignment) =>
                encode(ticket.id, assignment.id).pipe(
                    Effect.flatMap((payload) =>
                        effects.enqueue(HALT, assignment.id, payload)
                    )
                ),
            // The agent session owns input consumption: unread is what its Journal inbox holds untaken.
            unread: (ticketId) =>
                Effect.map(journal.inbox(ticketId), (inputs) =>
                    inputs.map((input) => input.id)
                ),
            activity: activities.get,
            holds: (ticketId, assignmentId) =>
                Effect.gen(function* () {
                    const held = {
                        launch: yield* effects.pending(LAUNCH, assignmentId),
                        delivery: yield* effects.pending(DELIVERY, ticketId),
                    };

                    const live = yield* activities.get(ticketId);

                    return live === undefined
                        ? held
                        : { ...held, session: live.assignmentId };
                }),
        };
    })
);
