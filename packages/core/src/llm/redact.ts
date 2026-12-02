// Owns the one rule of the model crossing: the host redacts a model's free text and its failures for the
// answering model's own secrets. Tool names, tool-call ids, arguments and argument keys are never rewritten, and
// no call is refused because of what a tool name contains.
import { Effect, Schema } from "effect";
import { AiError, LanguageModel, type Response, type Tool } from "effect/ai";
import type { Redactor } from "../plugins/redact.ts";

const errorTags = new Set(["_tag", "_id", "reason", "kind"]);

/**
 * The body of a refused request (a status that is no success) with the secrets replaced in every text of it.
 * The body of a success is never passed here: its text parts are redacted after the response is decoded.
 */
export const redactFailureBody = (text: string, redact: Redactor): string => {
    try {
        const body: Schema.Json = JSON.parse(text);

        return JSON.stringify(body, (_key, value: Schema.Json) =>
            typeof value === "string" ? redact(value) : value
        );
    } catch {
        return redact(text);
    }
};

/** Copy an AI failure through its schema so retry classification survives redaction. */
export const redactModelError = (
    error: AiError.AiError,
    redact: Redactor
): AiError.AiError =>
    Schema.decodeUnknownSync(AiError.AiError)(
        JSON.parse(
            JSON.stringify(
                Schema.encodeSync(AiError.AiError)(error),
                (key, value: Schema.Json) =>
                    key === "cause"
                        ? undefined
                        : typeof value === "string" && !errorTags.has(key)
                          ? redact(value)
                          : value
            )
        )
    );

/** One part of an answer: the text of a text part or a reasoning part is redacted, every other part is as it was. */
const redactPart = <
    Tools extends Record<string, Tool.Any>,
    Mode extends Response.ToolParametersMode,
>(
    part: Response.Part<Tools, Mode>,
    redact: Redactor
): Response.Part<Tools, Mode> =>
    part.type === "text" || part.type === "reasoning"
        ? { ...part, text: redact(part.text) }
        : part;

/**
 * `model` with the free text of each answer redacted: the assistant's text and its reasoning text. A tool call
 * passes exactly as the model gave it: its name, its id, its arguments and their keys.
 */
export const redactModel = (
    model: LanguageModel.LanguageModel,
    redact: Redactor
): LanguageModel.LanguageModel => ({
    ...model,
    // SAFETY: options pass through unchanged and each answer keeps its response and parameter mode.
    generateText: ((
        options: Parameters<LanguageModel.LanguageModel["generateText"]>[0]
    ) =>
        model
            .generateText(options)
            .pipe(
                Effect.map(
                    (answer) =>
                        new LanguageModel.GenerateTextResponse(
                            answer.content.map((part) =>
                                redactPart(part, redact)
                            )
                        )
                )
            )) as LanguageModel.LanguageModel["generateText"],
});
