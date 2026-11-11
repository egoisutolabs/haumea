// The repair of a Ticket's tool calls after a restart or a stop: every call gets a result, and the calls whose
// effect nobody can know are named.
import { Effect, type Context } from "effect";
import type { Journal } from "../agent/journal.ts";
import { toolResults, unansweredCalls } from "../agent/loop.ts";
import { capped, errorOutput, type AgentTool } from "../agent/tool.ts";
import type { Ticket } from "../core/models/ticket.ts";
import type { EngineCalls } from "./engine-calls.ts";
import { tierOf, type GuardServices } from "./guard.ts";
import { isHostTool } from "./host-tool.ts";
import type { ExecutorSettings, Uncertain } from "./runtime.ts";

/** The text of a cut call that may not run again. */
export const INTERRUPTED =
    "interrupted: the host restarted while this call ran. It may or may not have taken effect. Check its effect before you call it again.";

/** The text of a call that the model made but that never ran, such as one that waited for an approval. */
export const NOT_RUN =
    "not run: the host restarted before this call ran. It had no effect. Call it again if you still need it.";

/**
 * Every tool call in the transcript must have a result before the next model turn. After a crash:
 * - a saved outcome that missed the transcript is used as it is;
 * - pi-durable's rule for a cut call with an intent: a `safe` call runs again, any other gets `interrupted`;
 * - a call without an intent never ran, as the intent is written before a call runs (host tools write
 *   none, so they get `interrupted`).
 * The results go into the transcript in one message. A second repair finds nothing to do.
 */
export const reconciler = (deps: {
    readonly journal: Journal["Service"];
    /** The tools by name, read at each use. */
    readonly toolsByName: () => ReadonlyMap<string, AgentTool>;
    readonly config: ExecutorSettings["Service"];
    readonly services: Context.Context<GuardServices>;
    readonly calls: Pick<EngineCalls["Service"], "recordUncertain">;
}) => {
    const { journal, toolsByName, services } = deps;

    // The Ticket records an unknown call before the call gets its result: a crash between the two finds the
    // intent without an outcome again. The answer names it too, for the caller.
    const unknown = (ticketId: string, call: Uncertain) =>
        Effect.as(deps.calls.recordUncertain(ticketId, [call]), call);

    return (ticket: Ticket) =>
        Effect.gen(function* () {
            const ticketId = ticket.id;

            const missing = unansweredCalls(
                yield* journal.transcript(ticketId)
            );

            const uncertain: Array<Uncertain> = [];

            const outputs = yield* Effect.forEach(missing, (call) =>
                Effect.gen(function* () {
                    const saved = yield* journal.outcome(call.id);
                    const intent = yield* journal.intent(call.id);

                    // The history keeps a saved outcome as it keeps a new result: cut when it is too long. A
                    // saved outcome that says "unknown" is recorded again: the first record may be lost.
                    if (saved !== undefined) {
                        if (
                            saved.unknownOutcome === true &&
                            intent?.replay === "unsafe"
                        )
                            uncertain.push(
                                yield* unknown(ticketId, {
                                    callId: intent.id,
                                    tool: intent.tool,
                                })
                            );

                        return capped(saved, deps.config.maxResultChars);
                    }

                    if (intent === undefined)
                        return errorOutput(
                            isHostTool(call.name) ? INTERRUPTED : NOT_RUN
                        );

                    const tool = toolsByName().get(intent.tool);

                    // A replay is a new action: the current Policy must still make it `read` (invariant 7).
                    const stillRead =
                        tool !== undefined &&
                        intent.replay === "safe" &&
                        (yield* tierOf(ticket, intent.tool, intent.args).pipe(
                            Effect.provide(services)
                        )) === "read";

                    if (!stillRead || tool === undefined)
                        uncertain.push(
                            yield* unknown(ticketId, {
                                callId: intent.id,
                                tool: intent.tool,
                            })
                        );

                    const output =
                        stillRead && tool !== undefined
                            ? yield* tool.run(intent.args, {
                                  id: intent.id,
                              })
                            : {
                                  ...errorOutput(INTERRUPTED),
                                  unknownOutcome: true,
                              };

                    yield* journal.finish(intent.id, output);

                    return output;
                })
            );

            // Intents that no transcript call names end as interrupted, so they are not repaired again.
            for (const intent of yield* journal.unfinished(ticketId)) {
                uncertain.push(
                    yield* unknown(ticketId, {
                        callId: intent.id,
                        tool: intent.tool,
                    })
                );
                yield* journal.finish(
                    intent.id,
                    // The outcome says "unknown" too, so a later repair can tell it from a plain error.
                    { ...errorOutput(INTERRUPTED), unknownOutcome: true }
                );
            }

            if (missing.length > 0)
                yield* journal.append(ticketId, toolResults(missing, outputs));

            return uncertain;
        });
};

/**
 * The calls that a stop cut: each has an intent and no outcome, so its effect is unknown. `record` gets them first,
 * then they get an `interrupted` result.
 */
export const cutCalls = (
    journal: Journal["Service"],
    ticketId: string,
    record: (cut: ReadonlyArray<Uncertain>) => Effect.Effect<void>
) =>
    Effect.gen(function* () {
        // A call that the stop cut has an intent and no outcome: its effect is unknown.
        const cut = (yield* journal.unfinished(ticketId)).map((intent) => ({
            callId: intent.id,
            tool: intent.tool,
        }));

        // The Ticket records them before they get a result: a crash between the two finds them again.
        if (cut.length > 0) yield* record(cut);

        yield* Effect.forEach(
            cut,
            (call) => journal.finish(call.callId, errorOutput(INTERRUPTED)),
            { discard: true }
        );

        return cut;
    });
