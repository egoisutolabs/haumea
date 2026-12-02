// One tool of an MCP server as an agent tool: its name, its call through the server's connection, its result as text.
import { Effect, Predicate, Schema } from "effect";
import type { McpClient, McpClientError, McpSchema } from "effect/ai";
import {
    errorOutput,
    textOutput,
    type AgentTool,
    type ToolArgs,
} from "../../agent/tool.ts";
import { redactSchema } from "../../agent/tool-schema-text.ts";
import type { Connection } from "../connection.ts";

/** How long one MCP tool call can run. */
const CALL_TIMEOUT = "2 minutes";

/** The connection to one MCP server. */
export type Link = Connection<
    McpClient.McpClient,
    McpClientError.McpClientError
>;

/** Whether a failed request means the connection is gone, so that the next call must open a new one. */
export const broken = (error: McpClientError.McpClientError): boolean =>
    Predicate.isTagged(error.reason, "TransportError") ||
    Predicate.isTagged(error.reason, "ClosedError");

/**
 * Whether the server may have done the work of a failed call: the request left haumea, and no answer of the tool
 * came. A broken connection is one case; a call that ran out of time is another, as the server can still end it;
 * and so is an HTTP status of 500 or more, which a gateway gives when the server behind it did not answer in time.
 */
export const maybeDone = (error: McpClientError.McpClientError): boolean => {
    const { reason } = error;

    return (
        broken(error) ||
        Predicate.isTagged(reason, "TimeoutError") ||
        (Predicate.isTagged(reason, "HttpError") && reason.status >= 500)
    );
};

const JsonObject = Schema.Record(Schema.String, Schema.Json);

/** The model-facing text of an MCP result: text blocks as they are, other blocks as JSON. */
export const resultText = (result: McpSchema.CallToolResult): string =>
    result.content
        .map((block) =>
            "text" in block && block.type === "text"
                ? block.text
                : JSON.stringify(block)
        )
        .join("\n");

/**
 * Replaces the secrets that the host handed to one tool server (its headers, its `env`) in a text of that server.
 * The app gives it: this module knows no config.
 */
export type ServerRedactor = (text: string) => string;

/**
 * The agent tool of one tool that a server lists. Its name starts with the server's name. Every text that comes
 * from the server (the description, the texts of the argument schema, a result, a failure) passes `redact` before
 * the model or the Journal gets it. The names of the tool and of its arguments stay.
 */
export const toAgentTool = (
    server: string,
    link: Link,
    descriptor: McpSchema.Tool,
    redact: ServerRedactor = (text) => text
): AgentTool => ({
    // Providers allow at most 64 characters of [A-Za-z0-9_-].
    name: `${server}_${descriptor.name}`
        .replace(/[^A-Za-z0-9_-]/g, "_")
        .slice(0, 64),
    description: redact(
        descriptor.description ?? descriptor.title ?? descriptor.name
    ),
    parameters: Schema.decodeUnknownSync(JsonObject)(
        redactSchema(
            Schema.decodeUnknownSync(JsonObject)(descriptor.inputSchema),
            redact
        )
    ),
    readOnlyHint: descriptor.annotations?.readOnlyHint === true,
    run: (args: ToolArgs) =>
        link
            .use((client) =>
                client.callTool(
                    { tool: descriptor, arguments: args },
                    { timeout: CALL_TIMEOUT }
                )
            )
            .pipe(
                Effect.map((result) => {
                    const output = redact(resultText(result));

                    return result.isError === true
                        ? errorOutput(output)
                        : textOutput(output);
                }),
                // No connection: the call never left haumea.
                Effect.catchTag("NotConnected", (error) =>
                    Effect.succeed(errorOutput(error.message))
                ),
                // The answer was lost, or did not come in time: the server may have done the work. The model reads
                // that, and the host records a write for a person to check.
                Effect.catch((error) =>
                    Effect.succeed(
                        maybeDone(error)
                            ? {
                                  ...errorOutput(
                                      `The tool server ${server} gave no answer to this call (${redact(error.message)}). Its effect is unknown: check before you call it again.`
                                  ),
                                  unknownOutcome: true,
                              }
                            : errorOutput(redact(String(error)))
                    )
                )
            ),
});
