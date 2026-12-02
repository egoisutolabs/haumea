// The polls of watches. A `watch` timer queues a `poll` effect, so a slow tool never holds back other timers; the
// effect calls the tool through the gates, records the call for evidence, and gives the result to the Engine. No model
// runs.
import { Clock, Effect, Context, Layer, Schema } from "effect";
import { Journal } from "../agent/journal.ts";
import type { AgentTool } from "../agent/tool.ts";
import {
    type EngineForExecutor,
    Engine,
    WATCH,
    WatchDue,
} from "../core/engine.ts";
import { type Ticket, isOpen } from "../core/models/ticket.ts";
import type { Watch } from "../core/models/watch.ts";
import { Store, Channels, PolicySource } from "../core/ports.ts";
import { EffectFailed, EffectQueue } from "../core/effects.ts";
import { handlers, type Handlers } from "../core/handlers.ts";
import { Toolbox } from "../tools/mcp.ts";
import { runGated, type CallGates, ToolGates } from "./tool/gates.ts";
import { tierOf } from "./guard.ts";

/** Execute a poll after the current Policy has allowed it as a read. */
export const pollCall = (
    deps: {
        readonly engine: EngineForExecutor;
        readonly store: Store["Service"];
        readonly journal: Journal["Service"];
        readonly gates: CallGates;
    },
    ticket: Ticket,
    watch: Watch,
    tool: AgentTool,
    tier: "read",
    still: () => Effect.Effect<string | undefined>
) =>
    Effect.gen(function* () {
        const { engine, store, journal, gates } = deps;
        const ticketId = ticket.id;
        const watchId = watch.id;

        const callId = `${ticketId}/${watchId}:${watch.polls + 1}`;

        const since = yield* Clock.currentTimeMillis;

        // A poll passes the gates as the agent's own call does: a watch is no way around a refusal.
        const polled = yield* runGated(
            gates,
            {
                ticket,
                callId,
                tool: tool.name,
                args: watch.args,
                tier,
            },
            tool,
            still
        );

        if (polled._tag === "Refused")
            return yield* engine.watchPolled(ticketId, watchId, {
                kind: "stopped",
                why: polled.why,
            });

        const { output } = polled;

        // The record is written after the call, as one write: a read needs no intent before it, and a
        // crash before the record polls again (reads are safe to repeat).
        // A poll that runs a second time (its effect was cut after this write) keeps its one record, with the
        // newest answer.
        const endedAt = yield* Clock.currentTimeMillis;

        yield* store.transact(
            Effect.gen(function* () {
                if ((yield* journal.intent(ticketId, callId)) === undefined)
                    yield* journal.begin({
                        id: callId,
                        ticketId,
                        tool: tool.name,
                        args: watch.args,
                        replay: "safe",
                        at: since,
                    });

                yield* journal.finish(callId, { ...output, endedAt }, ticketId);
            })
        );

        yield* engine.watchPolled(ticketId, watchId, {
            kind: "answered",
            callId,
            text: output.text,
            failed: output.isError,
        });
    });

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
            const gates = yield* ToolGates;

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

                    yield* pollCall(
                        { engine, store, journal, gates },
                        ticket,
                        watch,
                        tool,
                        tier,
                        () =>
                            Effect.gen(function* () {
                                const current = yield* store.ticket(ticketId);

                                if (current === undefined || !isOpen(current))
                                    return "the Ticket ended";

                                if (
                                    !current.watches?.some(
                                        (entry) => entry.id === watchId
                                    )
                                )
                                    return "the watch ended";

                                const now = yield* tierOf(
                                    current,
                                    tool.name,
                                    watch.args
                                ).pipe(
                                    Effect.provideService(PolicySource, policy),
                                    Effect.provideService(Channels, channels)
                                );

                                return now === "read"
                                    ? undefined
                                    : `the Policy changed: ${tool.name} is ${now} now`;
                            })
                    );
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
