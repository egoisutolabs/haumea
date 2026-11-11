// The polls of watches. A `watch` timer queues a `poll` effect, so a slow tool never holds back other timers; the
// effect calls the tool, records the call for evidence, and gives the result to the Engine. No model runs.
import { Clock, Context, Effect, Layer, Schema } from "effect";
import { Journal } from "../agent/journal.ts";
import {
    Engine,
    type EngineForExecutor,
    WATCH,
    WatchDue,
} from "../core/engine.ts";
import { EffectFailed, EffectQueue } from "../core/effects.ts";
import { handlers, type Handlers } from "../core/handlers.ts";
import { isOpen } from "../core/models/ticket.ts";
import { Channels, PolicySource, Store } from "../core/ports.ts";
import { Toolbox } from "../tools/mcp.ts";
import { tierOf } from "./guard.ts";

/** The effect kind of one poll. Its key names the watch and the poll's time; its payload is the timer's. */
export const POLL = "poll";

/** The poll handlers, built on the tools, the Journal and the Engine. */
export class PollEffects extends Context.Service<PollEffects, Handlers>()(
    "haumea/PollEffects"
) {
    static readonly layer = Layer.effect(
        PollEffects,
        Effect.gen(function* () {
            const engine: EngineForExecutor = yield* Engine;
            const store = yield* Store;
            const journal = yield* Journal;
            const effects = yield* EffectQueue;
            const toolbox = yield* Toolbox;
            const policy = yield* PolicySource;
            const channels = yield* Channels;

            const poll = (payload: string) =>
                Effect.gen(function* () {
                    const due = yield* Schema.decodeEffect(WatchDue)(
                        payload
                    ).pipe(
                        Effect.mapError(
                            (error) =>
                                new EffectFailed({ message: String(error) })
                        )
                    );

                    const { ticketId, watchId } = due;
                    const ticket = yield* store.ticket(ticketId);

                    const watch = ticket?.watches?.find(
                        (entry) => entry.id === watchId
                    );

                    // A watch that ended, or a Ticket that ended, polls no more.
                    if (
                        ticket === undefined ||
                        !isOpen(ticket) ||
                        watch === undefined
                    )
                        return;

                    // The list is read now: a tool server that connected late has its tools here.
                    const tool = toolbox.tools.find(
                        (candidate) => candidate.name === watch.tool
                    );

                    if (tool === undefined)
                        return yield* engine.watchPolled(ticketId, watchId, {
                            kind: "stopped",
                            why: `${watch.tool} is not connected`,
                        });

                    // A poll is a new action: the current Policy must still make it `read` (invariant 7).
                    const tier = yield* tierOf(
                        ticket,
                        tool.name,
                        watch.args
                    ).pipe(
                        Effect.provideService(PolicySource, policy),
                        Effect.provideService(Channels, channels)
                    );

                    if (tier !== "read")
                        return yield* engine.watchPolled(ticketId, watchId, {
                            kind: "stopped",
                            why: `the Policy changed: ${tool.name} is ${tier} now`,
                        });

                    const callId = `${ticketId}/${watchId}:${watch.polls + 1}`;
                    const output = yield* tool.run(watch.args);

                    // The record is written after the call, as one write: a read needs no intent before it, and a
                    // crash before the record polls again (reads are safe to repeat).
                    yield* store.transact(
                        journal
                            .begin({
                                id: callId,
                                ticketId,
                                tool: tool.name,
                                args: watch.args,
                                replay: "safe",
                                at: yield* Clock.currentTimeMillis,
                            })
                            .pipe(
                                Effect.andThen(journal.finish(callId, output))
                            )
                    );

                    yield* engine.watchPolled(ticketId, watchId, {
                        kind: "answered",
                        callId,
                        text: output.text,
                        failed: output.isError,
                    });
                });

            return handlers({
                timers: {
                    [WATCH]: (timer) =>
                        effects.enqueue(
                            POLL,
                            `${timer.id}:${timer.at}`,
                            timer.payload
                        ),
                },
                effects: { [POLL]: { run: poll, limit: 4 } },
            });
        })
    );
}

/** The handlers of watches: the `watch` timer and the `poll` effect. */
export const pollHandlers = Effect.gen(function* () {
    return yield* PollEffects;
});
