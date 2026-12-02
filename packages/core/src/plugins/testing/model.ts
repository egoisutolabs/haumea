// Ask a plugin's custom model one question as the host does: through the adapter, with the answer checked and
// the plugin's secrets replaced. A test of a model needs no internal of the host.
import { Effect } from "effect";
import { Prompt } from "effect/ai";
import { toolkitOf } from "../../agent/model-request.ts";
import { plainFailure } from "../../llm/health.ts";
import { redactModel, redactModelError } from "../../llm/redact.ts";
import type { LoadedPlugin } from "../loaded.ts";
import {
    isCustomModel,
    type ModelMessage,
    type ModelResponse,
    type ModelTool,
    type ModelToolCall,
} from "../models.ts";
import { customModel } from "../models/adapter.ts";
import { redactorOf } from "../redact/registry.ts";

/** One request of a test: the history, and when needed the system prompt and the tools to offer. */
export interface AskModelRequest {
    readonly system?: string;
    readonly messages: ReadonlyArray<ModelMessage>;
    readonly tools?: ReadonlyArray<ModelTool>;
}

/** The tokens of an answer, as far as the model told them. */
interface UsageDraft {
    inputTokens?: number;
    outputTokens?: number;
}

/** A plain history message as the host's own message. */
const hostMessage = (message: ModelMessage): Prompt.MessageEncoded => {
    if (message.role === "user") return { role: "user", content: message.text };

    if (message.role === "tool")
        return {
            role: "tool",
            content: message.results.map((result) => ({
                type: "tool-result",
                id: result.id,
                name: result.name,
                isFailure: result.isError,
                result: result.text,
            })),
        };

    return {
        role: "assistant",
        content: [
            ...(message.text === ""
                ? []
                : [{ type: "text" as const, text: message.text }]),
            ...message.toolCalls.map((call) => ({
                type: "tool-call" as const,
                id: call.id,
                name: call.name,
                params: call.arguments,
            })),
        ],
    };
};

/**
 * Call the custom model `name` of the plugin exactly as the host calls it for a role: `generate` gets the plain
 * request, its answer is checked against the response contract, and its text is redacted for the plugin's
 * secrets. The Effect fails with the sentence a person would read on the health board when the model fails, is
 * late, or answers what the host cannot use. The model's own cause is in the log, as in the host. The model runs
 * in the caller's fiber.
 */
export const modelAsked = (
    plugin: LoadedPlugin,
    name: string,
    request: AskModelRequest
): Effect.Effect<ModelResponse, Error> =>
    Effect.suspend(() => asked(plugin, name, request));

const asked = (
    plugin: LoadedPlugin,
    name: string,
    request: AskModelRequest
): Effect.Effect<ModelResponse, Error> => {
    const model = (plugin.models ?? []).find((entry) => entry.name === name);

    if (model === undefined)
        throw new Error(`Plugin ${plugin.name} has no model ${name}.`);

    if (!isCustomModel(model))
        throw new Error(
            `The model ${name} of the plugin ${plugin.name} is an endpoint, not a custom model: it has no \`generate\` to call. Test it against a local HTTP server.`
        );

    const redact = redactorOf(plugin);

    const asked = {
        subject: `The model ${name} of the plugin ${plugin.name}`,
        custom: true,
    };

    return Effect.gen(function* () {
        const made = redactModel(yield* customModel(model, redact), redact);

        const answer = yield* made.generateText({
            prompt: Prompt.setSystem(
                Prompt.make(request.messages.map(hostMessage)),
                request.system ?? ""
            ),
            toolkit: toolkitOf(
                (request.tools ?? []).map((tool) => ({
                    ...tool,
                    readOnlyHint: false,
                    run: () => Effect.die("askModel runs no tool."),
                }))
            ),
            disableToolCallResolution: true,
        });

        const usage: UsageDraft = {};
        const { inputTokens, outputTokens } = answer.usage;

        if (inputTokens.total !== undefined)
            usage.inputTokens = inputTokens.total;

        if (outputTokens.total !== undefined)
            usage.outputTokens = outputTokens.total;

        return {
            text: answer.text,
            toolCalls: answer.toolCalls.map((call): ModelToolCall => ({
                id: call.id,
                name: call.name,
                // SAFETY: the adapter decoded the arguments as a record of JSON values.
                arguments: call.params as ModelToolCall["arguments"],
            })),
            usage,
        };
    }).pipe(
        Effect.mapError(
            (error) =>
                new Error(plainFailure(redactModelError(error, redact), asked))
        )
    );
};
