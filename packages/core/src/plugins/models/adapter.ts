// Owns the adapter from a plugin's `generate` to the language model that the roles use, and the plain request
// it makes: the host's prompt and tools without any type of the AI library.
import { Duration, Effect, Option, Schema, Stream } from "effect";
import {
    AiError,
    LanguageModel,
    type Prompt,
    type Response,
    Tool,
} from "effect/ai";
import { LiveTurn } from "../../agent/live-text.ts";
import { MODEL_TIMEOUT } from "../../agent/model-request.ts";
import { ToolArgs } from "../../agent/tool.ts";
import { liveWriter } from "../../llm/live.ts";
import type { Redactor } from "../redact.ts";
import { modelOwnerOf } from "../redact/registry.ts";
import { PluginDeadline, type PluginFailure, ran } from "../work.ts";
import {
    type CustomModel,
    type ModelMessage,
    type BoundModelRequest,
    ModelResponse,
    type ModelTool,
    type ModelToolCall,
} from "../models.ts";

// The plain request of a custom model.

const decodeArgs = Schema.decodeUnknownOption(ToolArgs);

/** The text parts of a message in order. The agent loop sends no files, and a custom model gives no reasoning. */
const textOf = (parts: ReadonlyArray<{ readonly type: string }>): string =>
    parts
        .flatMap((part) =>
            part.type === "text" &&
            "text" in part &&
            typeof part.text === "string"
                ? [part.text]
                : []
        )
        .join("\n");

const callsOf = (
    parts: ReadonlyArray<Prompt.AssistantMessagePart>
): ReadonlyArray<ModelToolCall> =>
    parts.flatMap((part) =>
        part.type === "tool-call"
            ? [
                  {
                      id: part.id,
                      name: part.name,
                      arguments: Option.getOrElse(
                          decodeArgs(part.params),
                          () => ({})
                      ),
                  },
              ]
            : []
    );

/** One history message in the plain form, or nothing for a system message: those go into `system`. */
const messageOf = (message: Prompt.Message): ReadonlyArray<ModelMessage> => {
    if (message.role === "user")
        return [{ role: "user", text: textOf(message.content) }];

    if (message.role === "assistant")
        return [
            {
                role: "assistant",
                text: textOf(message.content),
                toolCalls: callsOf(message.content),
            },
        ];

    if (message.role === "tool")
        return [
            {
                role: "tool",
                results: message.content.flatMap((part) =>
                    part.type === "tool-result"
                        ? [
                              {
                                  id: part.id,
                                  name: part.name,
                                  text:
                                      typeof part.result === "string"
                                          ? part.result
                                          : (JSON.stringify(part.result) ?? ""),
                                  isError: part.isFailure,
                              },
                          ]
                        : []
                ),
            },
        ];

    return [];
};

const toolOf = (tool: Tool.Any): ModelTool => ({
    name: tool.name,
    description: Tool.getDescription(tool) ?? "",
    // SAFETY: a JSON Schema document is one JSON object.
    parameters: Tool.getJsonSchema(tool) as ModelTool["parameters"],
});

/**
 * The plain request for one model call: system texts joined, the history in order, and the advertised tools.
 * `onText` takes the pieces of the answer that the plugin shows while it writes.
 */
export const modelRequest = (
    options: Pick<LanguageModel.ProviderOptions, "prompt" | "tools">,
    onText: (delta: string) => void = () => undefined
): BoundModelRequest => ({
    system: options.prompt.content
        .flatMap((message) =>
            message.role === "system" ? [message.content] : []
        )
        .join("\n\n"),
    messages: options.prompt.content.flatMap(messageOf),
    tools: options.tools.map(toolOf),
    onText,
});

// The adapter.

const SECONDS = Duration.toSeconds(MODEL_TIMEOUT);

const decode = Schema.decodeUnknownEffect(ModelResponse, {
    onExcessProperty: "error",
});

type Reason = ConstructorParameters<typeof AiError.AiError>[0]["reason"];

const failed = (reason: Reason) =>
    new AiError.AiError({ module: "haumea", method: "generateText", reason });

const causeText = (failure: PluginFailure): string =>
    (failure.cause instanceof Error
        ? failure.cause.message
        : String(failure.cause)
    ).slice(0, 500);

/** A deadline and a failure inside the plugin are both failures that can pass, as for an endpoint. */
const callFailed = (name: string, failure: PluginFailure) =>
    failed(
        failure instanceof PluginDeadline
            ? new AiError.NetworkError({
                  reason: "TransportError",
                  method: "generate",
                  url: "",
                  description: `The plugin model "${name}" gave no answer in ${MODEL_TIMEOUT}.`,
              })
            : new AiError.InternalProviderError({
                  description: `The plugin model "${name}" failed: ${causeText(failure)}`,
              })
    );

/** The response as the parts of one finished answer. Usage the plugin did not give stays unknown, not zero. */
const partsOf = (response: ModelResponse): Array<Response.PartEncoded> => {
    const calls = response.toolCalls ?? [];

    return [
        ...(response.text
            ? [{ type: "text" as const, text: response.text }]
            : []),
        ...calls.map((call) => ({
            type: "tool-call" as const,
            id: call.id,
            name: call.name,
            params: call.arguments,
            providerExecuted: false,
        })),
        {
            type: "finish",
            reason: calls.length > 0 ? "tool-calls" : "stop",
            usage: {
                inputTokens: { total: response.usage?.inputTokens },
                outputTokens: { total: response.usage?.outputTokens },
            },
        },
    ];
};

/**
 * The language model of a custom plugin model. Each request runs `generate` with the usual model deadline, which
 * interrupts it, and checks the answer before any of it is used. The host adds redaction and metering around it.
 * The text that the plugin gives to `onText` passes `redact` and joins the live text of the turn, when a person
 * can watch it. That text is a preview: the answer is only what `generate` gives back.
 */
export const customModel = (
    model: CustomModel,
    redact: Redactor = (text) => text
) => {
    const plugin = modelOwnerOf(model);

    return customModelOf(model, redact, plugin);
};

const customModelOf = (
    model: CustomModel,
    redact: Redactor,
    plugin: string | undefined
) =>
    LanguageModel.make({
        generateText: (options) =>
            Effect.gen(function* () {
                const target = yield* LiveTurn;

                if (target === undefined)
                    return yield* ran(
                        () => model.generate(modelRequest(options)),
                        SECONDS
                    );

                const writer = liveWriter(target, redact);

                return yield* ran(
                    () =>
                        model.generate(
                            modelRequest(options, (delta) => {
                                // A plugin is often JavaScript: a piece may be something that is no text.
                                if (typeof delta === "string")
                                    writer.write(delta);
                            })
                        ),
                    SECONDS
                ).pipe(Effect.ensuring(Effect.sync(writer.close)));
            }).pipe(
                // The plugin's own words for the failure are the only way to debug it: a person reads them in
                // the log, with the plugin's secrets replaced.
                Effect.tapError((failure) =>
                    Effect.logWarning("a plugin's model failed", {
                        plugin: plugin ?? "(unknown)",
                        model: model.name,
                        error: redact(causeText(failure)),
                    })
                ),
                Effect.mapError((failure) => callFailed(model.name, failure)),
                Effect.flatMap((answer) =>
                    decode(answer).pipe(
                        Effect.mapError((error) =>
                            failed(
                                new AiError.InvalidOutputError({
                                    description: `The plugin model "${model.name}" gave a response that cannot be used: ${error.message.slice(0, 500)}`,
                                })
                            )
                        )
                    )
                ),
                Effect.map(partsOf)
            ),
        streamText: () =>
            Stream.fail(
                failed(
                    new AiError.UnknownError({
                        description: `The plugin model "${model.name}" does not stream.`,
                    })
                )
            ),
    });
