// One model request with the rules of every model call: a time limit, a retry of a failure that can pass, a log line.
import { Clock, Context, Effect, Schedule } from "effect";
import { AiError, LanguageModel, Prompt, Tool, Toolkit } from "effect/ai";
import { plainFailure } from "../llm/health.ts";
import { LiveTurn } from "./live-text.ts";
import type { AgentSpec } from "./loop.ts";
import type { AgentTool } from "./tool.ts";

/** How long one model request may take. A request that takes longer counts as a failure that can pass. */
export const MODEL_TIMEOUT = "10 minutes";

/** How often a model request that failed for a passing reason runs again, and the first and longest wait (pi). */
export const MODEL_RETRIES = 3;

const RETRY_WAITS = ["2 seconds", "1 minute"] as const;

/**
 * What to do when a model request got no answer within the time limit, before the request fails. The model service
 * sets it for its models (`withModel` in `llm.ts`), to mark the role on the health board. Nothing by default.
 */
export const ModelSilence = Context.Reference<Effect.Effect<void>>(
    "haumea/ModelSilence",
    { defaultValue: () => Effect.void }
);

const timedOut = () =>
    new AiError.AiError({
        module: "haumea",
        method: "generateText",
        reason: new AiError.NetworkError({
            reason: "TransportError",
            method: "POST",
            url: "",
            description: `The model gave no answer in ${MODEL_TIMEOUT}.`,
        }),
    });

/**
 * One model request, with the rules of every model call: a time limit, and a failure that can pass (a rate limit, a
 * provider error, the network) tried again with a doubling wait (pi's retry). A model request has no effect on any
 * system, so it is safe to repeat. Each attempt is one span; each answer is one log line with its token usage.
 */
const request = <A, R>(
    call: Effect.Effect<A, AiError.AiError, R>,
    usage: (answer: A) => Readonly<Record<string, number | undefined>>
) =>
    Effect.gen(function* () {
        const since = yield* Clock.currentTimeMillis;

        const answer = yield* call.pipe(
            Effect.timeoutOrElse({
                duration: MODEL_TIMEOUT,
                orElse: () =>
                    ModelSilence.pipe(
                        Effect.flatMap((silence) => silence),
                        Effect.andThen(Effect.fail(timedOut()))
                    ),
            }),
            Effect.withSpan("agent.model")
        );

        yield* Effect.logInfo("model call", {
            ...usage(answer),
            ms: (yield* Clock.currentTimeMillis) - since,
        });

        return answer;
    }).pipe(
        // A person reads the warning: it is the plain sentence. The error's own text is for a debug session.
        Effect.tapError((error) =>
            Effect.logWarning("model call failed", {
                error: plainFailure(error),
                retryable: error.isRetryable,
            }).pipe(
                Effect.andThen(
                    Effect.logDebug("model call failed: the error", {
                        error: error.message.slice(0, 500),
                    })
                )
            )
        ),
        Effect.retry({
            times: MODEL_RETRIES,
            schedule: Schedule.min([
                Schedule.exponential(RETRY_WAITS[0]),
                Schedule.spaced(RETRY_WAITS[1]),
            ]),
            while: (error) => error.isRetryable,
        })
    );

/** Advertise the tools to the model. The loop runs the calls itself. */
export const toolkitOf = (tools: ReadonlyArray<AgentTool>) =>
    Toolkit.make(
        ...tools.map((tool) =>
            Tool.dynamic(tool.name, {
                description: tool.description,
                parameters: tool.parameters,
            })
        )
    );

/**
 * The model request of one turn of a run: the history under the agent's system prompt, with its tools advertised.
 * An agent with a live target shows the text of the turn while the model writes it; the answer is the same.
 */
export const modelTurn = (
    spec: AgentSpec,
    toolkit: ReturnType<typeof toolkitOf>,
    history: ReadonlyArray<Prompt.Message>,
    turn: number
) =>
    request(
        LanguageModel.generateText({
            prompt: Prompt.setSystem(Prompt.fromMessages(history), spec.system),
            toolkit,
            disableToolCallResolution: true,
        }).pipe(Effect.provideService(LiveTurn, spec.live)),
        (answer) => ({
            turn,
            messages: history.length,
            inputTokens: answer.usage.inputTokens.total,
            cachedTokens: answer.usage.inputTokens.cacheRead,
            outputTokens: answer.usage.outputTokens.total,
            toolCalls: answer.toolCalls.length,
        })
    );
