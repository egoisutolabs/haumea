// Owns one adapter by name: a custom model's `generate` for the "anthropic-messages" wire format (one POST to
// `<url>/v1/messages`). It is the example of the pattern: an adapter is a plain function from an address, a key
// and a model name to a `generate`, with two pure halves that a test can check against recorded JSON: the request
// body it sends, and the answer it reads.
// The rule of this folder: an adapter is named for a wire format, never for a provider, and it has no host and no
// version of the format built in. The address and the version are the author's, so nothing here goes stale.
import { Effect, Predicate, type Schema } from "effect";
import type {
    ModelMessage,
    ModelRequest,
    ModelResponse,
    ModelToolCall,
} from "../../models.ts";

/** What the adapter needs. `url` is the base address, without `/v1/messages`. */
export interface AnthropicMessagesOptions {
    readonly url: string;
    readonly apiKey: string;
    /** The model id the endpoint knows. */
    readonly model: string;
    /**
     * The version of the format that the requests are written for: the value of the `anthropic-version` header,
     * a date such as the endpoint's documentation names. It has no default: a version changes what the endpoint
     * accepts, so the author chooses it with the endpoint and the model.
     */
    readonly version: string;
    /** The most tokens of one answer. The default is 16000. */
    readonly maxTokens?: number;
    /** More headers, such as one a gateway in front of the endpoint needs. */
    readonly headers?: Readonly<Record<string, string>>;
}

const MAX_TOKENS = 16_000;

/** The tokens of an answer, as far as the endpoint told them. */
interface UsageDraft {
    inputTokens?: number;
    outputTokens?: number;
}

/** An answer while it is put together. */
interface AnswerDraft {
    text?: string;
    toolCalls?: ReadonlyArray<ModelToolCall>;
    usage: UsageDraft;
}

/** A JSON object of the wire format while it is put together. */
interface BodyDraft {
    [key: string]: Schema.Json;
}

/** One JSON object of the wire format. */
type Block = { readonly [key: string]: Schema.Json };

/** One history message in the wire format, or nothing for an assistant message that said nothing. */
const wireMessage = (message: ModelMessage): ReadonlyArray<Block> => {
    if (message.role === "user")
        return [{ role: "user", content: message.text }];

    if (message.role === "tool")
        return [
            {
                role: "user",
                // Every result of one round goes back in one message.
                content: message.results.map((result) => ({
                    type: "tool_result",
                    tool_use_id: result.id,
                    content: result.text,
                    is_error: result.isError,
                })),
            },
        ];

    const content = [
        // The format refuses an empty text block.
        ...(message.text === "" ? [] : [{ type: "text", text: message.text }]),
        ...message.toolCalls.map((call) => ({
            type: "tool_use",
            id: call.id,
            name: call.name,
            input: call.arguments,
        })),
    ];

    return content.length === 0 ? [] : [{ role: "assistant", content }];
};

/** The body of one request in the wire format. Pure: a test compares it with a recorded body. */
export const anthropicMessagesBody = (
    options: Pick<AnthropicMessagesOptions, "model" | "maxTokens">,
    request: Pick<ModelRequest, "system" | "messages" | "tools">
) => {
    const body: BodyDraft = {
        model: options.model,
        max_tokens: options.maxTokens ?? MAX_TOKENS,
    };

    // The format takes no empty system text and no empty list of tools.
    if (request.system !== "") body["system"] = request.system;

    body["messages"] = request.messages.flatMap(wireMessage);

    if (request.tools.length > 0)
        body["tools"] = request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.parameters,
        }));

    return body;
};

const isRecord = (value: Schema.Json | undefined): value is Block =>
    typeof value === "object" && value !== null && !Array.isArray(value);

/** A field of a JSON object, or nothing when the value is no object or has no such field. */
const field = (
    value: Schema.Json | undefined,
    key: string
): Schema.Json | undefined =>
    isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined;

const tokens = (
    usage: Schema.Json | undefined,
    key: string
): number | undefined => {
    const value = field(usage, key);

    return Predicate.isNumber(value) && Number.isInteger(value) && value >= 0
        ? value
        : undefined;
};

/** The tool call of one `tool_use` block. A block without an id or a name is a broken answer. */
const toolCall = (block: Schema.Json): ModelToolCall => {
    const id = field(block, "id");
    const name = field(block, "name");
    const input = field(block, "input");

    if (!Predicate.isString(id) || !Predicate.isString(name))
        throw new Error(
            "The endpoint's answer has a tool_use block without an id or a name."
        );

    return {
        id,
        name,
        arguments: isRecord(input) ? input : {},
    };
};

/**
 * The answer of one response body of the wire format, as haumea's plain response. Pure: a test gives it a
 * recorded body. A body that is no answer throws with what was wrong: the host logs it as the model's failure.
 */
export const anthropicMessagesAnswer = (body: Schema.Json): ModelResponse => {
    const blocks = field(body, "content");

    if (!Array.isArray(blocks))
        throw new Error(
            "The endpoint's answer has no `content` list, so it is not an answer of the anthropic-messages format."
        );

    const reason = field(body, "stop_reason");

    if (reason === "refusal")
        throw new Error(
            "The model declined the request (stop_reason refusal)."
        );

    if (reason === "max_tokens")
        throw new Error(
            "The answer was cut at the token limit (stop_reason max_tokens). Raise `maxTokens` of the adapter."
        );

    const text = blocks
        .flatMap((block: Schema.Json) => {
            const written = field(block, "text");

            return field(block, "type") === "text" &&
                Predicate.isString(written)
                ? [written]
                : [];
        })
        .join("");

    const toolCalls = blocks.flatMap((block: Schema.Json) =>
        field(block, "type") === "tool_use" ? [toolCall(block)] : []
    );

    const usage: UsageDraft = {};
    const inputTokens = tokens(field(body, "usage"), "input_tokens");
    const outputTokens = tokens(field(body, "usage"), "output_tokens");

    if (inputTokens !== undefined) usage.inputTokens = inputTokens;

    if (outputTokens !== undefined) usage.outputTokens = outputTokens;

    const answer: AnswerDraft = { usage };

    if (text !== "") answer.text = text;

    if (toolCalls.length > 0) answer.toolCalls = toolCalls;

    return answer;
};

/** The endpoint's own words for a failed request: the message of its error body, or the start of the body. */
const failureText = (status: number, body: string): string => {
    let message: string | undefined;

    try {
        const parsed: Schema.Json = JSON.parse(body);
        const error = field(parsed, "error");
        const told = field(error, "message");
        const kind = field(error, "type");

        if (Predicate.isString(told))
            message = Predicate.isString(kind) ? `${kind}: ${told}` : told;
    } catch {
        // The body is not JSON: its start is told as it is.
    }

    return `The endpoint answered ${status}: ${message ?? body.slice(0, 300)}`;
};

/**
 * `generate` for an endpoint that speaks the anthropic-messages wire format:
 * `haumea.model({ name: "claude", generate: haumea.adapters.anthropicMessages({ url, apiKey, model, version }) })`.
 * It sends one request for each model turn, which an interruption aborts, and streams nothing.
 */
export const anthropicMessages = (
    options: AnthropicMessagesOptions
): ((request: ModelRequest) => Effect.Effect<ModelResponse, Error>) => {
    for (const key of ["url", "apiKey", "model", "version"] as const)
        if (!Predicate.isString(options?.[key]) || options[key] === "")
            throw new TypeError(
                `haumea.adapters.anthropicMessages needs the text \`${key}\`. It takes { url, apiKey, model, version }, and maxTokens and headers when needed. \`version\` is the value of the \`anthropic-version\` header that the endpoint's documentation names.`
            );

    const address = `${options.url.replace(/\/+$/, "")}/v1/messages`;

    return (request) =>
        Effect.tryPromise({
            try: (signal) => sent(address, options, request, signal),
            catch: (error) =>
                error instanceof Error ? error : new Error(String(error)),
        });
};

/** One request to the endpoint, and its answer as a response. The signal aborts it when the host stops waiting. */
const sent = async (
    address: string,
    options: AnthropicMessagesOptions,
    request: ModelRequest,
    signal: AbortSignal
): Promise<ModelResponse> => {
    const response = await fetch(address, {
        method: "POST",
        signal,
        headers: {
            ...options.headers,
            "content-type": "application/json",
            "x-api-key": options.apiKey,
            "anthropic-version": options.version,
        },
        body: JSON.stringify(anthropicMessagesBody(options, request)),
    });

    const body = await response.text();

    if (!response.ok) throw new Error(failureText(response.status, body));

    let parsed: Schema.Json;

    try {
        parsed = JSON.parse(body);
    } catch {
        throw new Error("The endpoint's answer is not JSON.");
    }

    return anthropicMessagesAnswer(parsed);
};
