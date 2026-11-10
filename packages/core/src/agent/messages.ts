// The messages of a history as the loop makes and reads them: an input, the results of a round, the calls a crash cut.
import { Option, Schema } from "effect";
import { Prompt } from "effect/ai";
import type { ToolCall } from "./run-types.ts";
import { errorOutput, ToolArgs, type ToolOutput } from "./tool.ts";

/** The user message of one input text. */
export const userMessage = (text: string): Prompt.Message =>
    Prompt.makeMessage("user", {
        content: [Prompt.makePart("text", { text })],
    });

/** About how many tokens a history is: its characters by four (pi's estimate, for when no usage is known). */
export const estimateTokens = (
    history: ReadonlyArray<Prompt.Message>
): number =>
    Math.ceil(
        history.reduce(
            (chars, message) => chars + JSON.stringify(message.content).length,
            0
        ) / 4
    );

/** The arguments of a tool call, when they are one JSON object. */
export const decodeArgs = Schema.decodeUnknownOption(ToolArgs);

/** The tool message that carries the results of one round, in the order of the calls. */
export const toolResults = (
    calls: ReadonlyArray<ToolCall>,
    outputs: ReadonlyArray<ToolOutput>
): Prompt.Message =>
    Prompt.makeMessage("tool", {
        content: calls.map((call, index) => {
            const output = outputs[index] ?? errorOutput("No result.");

            return Prompt.makePart("tool-result", {
                id: call.id,
                name: call.name,
                isFailure: output.isError,
                // The model sees the id only as text, so it can cite the call as evidence in a Report.
                result: `[call ${call.id}]\n${output.text}`,
                providerExecuted: false,
            });
        }),
    });

/** The tool calls in a history that have no result after them, in order. A crash can leave them. */
export const unansweredCalls = (
    history: ReadonlyArray<Prompt.Message>
): ReadonlyArray<ToolCall> => {
    const answered = new Set<string>();
    const calls: Array<ToolCall> = [];

    for (const message of history) {
        if (message.role === "tool") {
            for (const part of message.content)
                if (part.type === "tool-result") answered.add(part.id);
        }

        if (message.role === "assistant") {
            for (const part of message.content) {
                if (part.type !== "tool-call") continue;

                calls.push({
                    id: part.id,
                    name: part.name,
                    args: Option.getOrElse(decodeArgs(part.params), () => ({})),
                });
            }
        }
    }

    return calls.filter((call) => !answered.has(call.id));
};
