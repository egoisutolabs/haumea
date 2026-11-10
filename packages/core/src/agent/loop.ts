// The agent loop: model turns and tool rounds, in Effect. A port of the design of pi-agent-core's loop.
import { Effect, Queue, Ref } from "effect";
import { AiError, LanguageModel, Prompt } from "effect/ai";
import { estimateTokens, toolResults, userMessage } from "./messages.ts";
import { modelTurn, toolkitOf } from "./model-request.ts";
import type {
    AgentSpec,
    AgentState,
    LoopHooks,
    RunResult,
} from "./run-types.ts";
import { toolRounds } from "./tool-round.ts";

export {
    estimateTokens,
    toolResults,
    unansweredCalls,
    userMessage,
} from "./messages.ts";

export { MODEL_RETRIES, MODEL_TIMEOUT } from "./model-request.ts";

export { newAgentState } from "./run-types.ts";

export type {
    AgentSpec,
    AgentState,
    CallVerdict,
    LoopHooks,
    RunResult,
    Steer,
    StopReason,
    ToolCall,
} from "./run-types.ts";

export { invalidArguments } from "./tool-round.ts";

/**
 * Run the agent on `input` until the model answers without a tool call, every result of a round
 * asks to terminate, or the run reaches `maxTurns`.
 */
export const run = (
    spec: AgentSpec,
    hooks: LoopHooks,
    state: AgentState,
    input: string,
    inputIds: ReadonlyArray<string> = []
): Effect.Effect<RunResult, AiError.AiError, LanguageModel.LanguageModel> =>
    Effect.gen(function* () {
        const toolkit = toolkitOf(spec.tools);

        const append = (
            message: Prompt.Message,
            carried: ReadonlyArray<string> = []
        ) =>
            Ref.update(state.history, (history) => [...history, message]).pipe(
                Effect.andThen(hooks.onMessage(message, carried))
            );

        // A turn boundary: messages steered in during the turn join the history now.
        const takeSteering = Effect.gen(function* () {
            const waiting = yield* Queue.clear(state.steering);

            yield* Effect.forEach(
                waiting,
                (steer) =>
                    append(userMessage(steer.text), steer.inputIds ?? []),
                {
                    discard: true,
                }
            );

            return waiting.length;
        });

        const rounds = toolRounds(spec, hooks);

        yield* append(userMessage(input), inputIds);

        let text = "";
        // What the last request carried and answered, as the provider counted it.
        let counted = 0;

        // The history of the next request. A long one is compacted first, when the host does that.
        const prepared = Effect.gen(function* () {
            const history = yield* Ref.get(state.history);

            if (hooks.compact === undefined) return history;

            const shorter = yield* hooks.compact(
                history,
                Math.max(counted, estimateTokens(history))
            );

            if (shorter === undefined) return history;

            yield* Ref.set(state.history, shorter);
            counted = 0;

            return shorter;
        });

        for (let turn = 0; turn < spec.maxTurns; turn++) {
            yield* takeSteering;

            const history = yield* prepared;

            const response = yield* modelTurn(spec, toolkit, history, turn);

            yield* Effect.forEach(
                Prompt.fromResponseParts(response.content).content,
                (message) => append(message),
                {
                    discard: true,
                }
            );
            text = response.text;
            counted =
                (response.usage.inputTokens.total ?? 0) +
                (response.usage.outputTokens.total ?? 0);

            const calls = rounds.read(response.toolCalls);

            if (calls.length === 0) {
                // A message steered in after the answer starts another turn.
                if ((yield* Queue.size(state.steering)) > 0) continue;

                return { text, stop: "answer" };
            }

            const outputs = yield* rounds.run(calls);

            yield* append(toolResults(calls, outputs));

            if (outputs.every((output) => output.terminate))
                return { text, stop: "terminated" };
        }

        return { text, stop: "turn_limit" };
    });
