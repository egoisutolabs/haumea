// The Executor port as durable effects (dsh: "the Engine calls it inside its commands, so each method only queues
// work"), and the handlers that do that work with the agent runtime after the commit: launch, delivery and halt. The
// delivery effect hands a Ticket's undelivered Inputs to the session of its running Assignment.
import { Effect, Schema, Context, Layer } from "effect";
import {
    EffectFailed,
    Later,
    type EffectHandler,
    EffectQueue,
} from "../core/effects.ts";
import { type EngineForExecutor, Engine } from "../core/engine.ts";
import { current, isLive } from "../core/lifecycle/assignment.ts";
import { currentAssignment, type TicketInput } from "../core/models/ticket.ts";
import { type Input, Store, Executor } from "../core/ports.ts";
import { handlers } from "../core/handlers.ts";
import { Journal } from "../agent/journal.ts";
import { AgentRuntime } from "./runtime.ts";
import { Activities } from "./activity.ts";

/** Launch a pending Assignment. The key is the Assignment id. */
export const LAUNCH = "launch";

/** Hand a Ticket's undelivered Inputs to its running Assignment. The key is the Ticket id. */
export const DELIVERY = "delivery";

/** End the run of an Assignment that ended. The key is the Assignment id. */
export const HALT = "halt";

const Target = Schema.fromJsonString(
    Schema.Struct({ ticketId: Schema.String, assignmentId: Schema.String })
);

/** The payload of an effect for the Assignment. */
export const encode = (ticketId: string, assignmentId: string) =>
    Schema.encodeEffect(Target)({ ticketId, assignmentId }).pipe(Effect.orDie);

/** The Ticket and the Assignment of a payload. A payload that does not decode fails the effect. */
export const target = (payload: string) =>
    Schema.decodeEffect(Target)(payload).pipe(
        Effect.mapError((error) => new EffectFailed({ message: String(error) }))
    );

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

/**
 * The delivery effect. The Inputs go to the session's Journal first, then the Engine records them as delivered,
 * and only then can the agent take them. A crash between the first two delivers again; the session keeps each
 * Input one time. After the record, a restart finds the Assignment overtaken and replaces it.
 */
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

            const recordDelivered = engine.inputsDelivered(
                ticketId,
                assignment.id,
                inputs.map((input) => input.id)
            );

            const delivered = yield* runtime.deliver(
                ticket,
                assignment.id,
                inputs,
                recordDelivered
            );

            if (!delivered) {
                return yield* new EffectFailed({
                    message: `The session of ${ticketId} runs another Assignment.`,
                });
            }
        }),
    limit: 8,
    retry: ["2 seconds", "1 minute"],
});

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

/** The Executor port: each method stores an effect, in the caller's transaction. */
export const QueuedExecutor = Layer.effect(
    Executor,
    Effect.gen(function* () {
        const effects = yield* EffectQueue;
        const journal = yield* Journal;
        const activities = yield* Activities;

        // Store one effect for the Assignment. The key says which effects are the same work.
        const enqueue = (
            kind: string,
            key: string,
            ticketId: string,
            assignmentId: string
        ) =>
            Effect.gen(function* () {
                const payload = yield* encode(ticketId, assignmentId);

                yield* effects.enqueue(kind, key, payload);
            });

        return {
            start: (ticket, assignment) =>
                enqueue(LAUNCH, assignment.id, ticket.id, assignment.id),
            deliver: (ticket, assignment) =>
                enqueue(DELIVERY, ticket.id, ticket.id, assignment.id),
            stop: (ticket, assignment) =>
                enqueue(HALT, assignment.id, ticket.id, assignment.id),
            // The agent session owns input consumption: unread is what its Journal inbox holds untaken.
            unread: (ticketId) =>
                Effect.map(journal.inbox(ticketId), (inputs) =>
                    inputs.map((input) => input.id)
                ),
            activity: activities.get,
            holds: (ticketId, assignmentId) =>
                Effect.gen(function* () {
                    const pending = {
                        launch: yield* effects.pending(LAUNCH, assignmentId),
                        delivery: yield* effects.pending(DELIVERY, ticketId),
                    };

                    const live = yield* activities.get(ticketId);

                    return live === undefined
                        ? pending
                        : {
                              ...pending,
                              session: live.assignmentId,
                              running: live.running,
                          };
                }),
        };
    })
);
