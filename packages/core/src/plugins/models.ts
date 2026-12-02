// Owns the two forms of a model that a plugin names: an OpenAI-compatible endpoint, or a function of its own
// with its plain contract: what the host sends to a plugin's `generate` and what it must answer.
import { Predicate, Schema } from "effect";
import type { Work } from "./work.ts";

// The plain contract of a custom model.

/** One tool call: the id that its result will carry, the tool name and the arguments as one JSON object. */
export const ModelToolCall = Schema.Struct({
    id: Schema.String.check(Schema.isMinLength(1)),
    name: Schema.String.check(Schema.isMinLength(1)),
    arguments: Schema.Record(Schema.String, Schema.Json),
});

/** The tool call contract, in a request's history and in a response. */
export type ModelToolCall = typeof ModelToolCall.Type;

const Tokens = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** What `generate` answers: text, tool calls, or both, and the tokens it used when it knows them. */
export const ModelResponse = Schema.Struct({
    text: Schema.optional(Schema.String),
    toolCalls: Schema.optional(Schema.Array(ModelToolCall)),
    usage: Schema.optional(
        Schema.Struct({
            inputTokens: Schema.optional(Tokens),
            outputTokens: Schema.optional(Tokens),
        })
    ),
});

/** The response contract of a custom model. */
export type ModelResponse = typeof ModelResponse.Type;

/** The result of one earlier tool call, as the model reads it. */
export interface ModelToolResult {
    readonly id: string;
    readonly name: string;
    readonly text: string;
    readonly isError: boolean;
}

/** One message of the history: what a person or the host said, what the model answered, or tool results. */
export type ModelMessage =
    | { readonly role: "user"; readonly text: string }
    | {
          readonly role: "assistant";
          readonly text: string;
          readonly toolCalls: ReadonlyArray<ModelToolCall>;
      }
    | {
          readonly role: "tool";
          readonly results: ReadonlyArray<ModelToolResult>;
      };

/** One tool the model may call. `parameters` is the JSON Schema of its arguments. */
export interface ModelTool {
    readonly name: string;
    readonly description: string;
    readonly parameters: Readonly<Record<string, Schema.Json>>;
}

/** One model request, as `generate` of `haumea.model` gets it. The host interrupts the work when it stops waiting. */
export interface ModelRequest {
    readonly system: string;
    readonly messages: ReadonlyArray<ModelMessage>;
    readonly tools: ReadonlyArray<ModelTool>;
}

/**
 * The request as the host gives it to a bound model: `onText` takes each piece of a streamed answer, for a person
 * who watches the Ticket. It is a preview only. The answer of the request is still what `generate` gives back.
 */
export interface BoundModelRequest extends ModelRequest {
    readonly onText?: (delta: string) => void;
}

/** A named model that a plugin runs itself, bound to the plugin's host (`haumea.model` declares it). */
export interface CustomModel {
    readonly name: string;
    readonly generate: (request: BoundModelRequest) => Work<ModelResponse>;
}

/** Tell a custom model from a named endpoint. */
export const isCustomModel = (
    model: CustomModel | { readonly url: string }
): model is CustomModel => "generate" in model;

// The two forms.

const ModelName = Schema.String.check(
    Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
);

/** One named endpoint. Its credentials belong only to the HTTP client. */
export const EndpointModel = Schema.Struct({
    name: ModelName,
    url: Schema.String.check(
        Schema.makeFilter((value) => {
            try {
                const url = new URL(value);

                return (
                    (url.protocol === "https:" || url.protocol === "http:") &&
                    !url.username &&
                    !url.password
                );
            } catch {
                return false;
            }
        })
    ),
    apiKey: Schema.optionalKey(Schema.String),
    headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    model: Schema.String.check(Schema.isMinLength(1)),
});

/** The endpoint form of a model. */
export type EndpointModel = typeof EndpointModel.Type;

const Custom = Schema.Struct({
    name: ModelName,
    generate: Schema.declare(Predicate.isFunction, { expected: "a function" }),
});

/** The check of one `models` entry at load: an entry with `generate` is a custom model, any other an endpoint. */
export const PluginModel = Schema.Union([Custom, EndpointModel]);

/** A model as the host holds it: a named endpoint, or a custom model bound to its plugin's host. */
export type PluginModel = EndpointModel | CustomModel;
