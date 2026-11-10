// The tool shape of the agent loop: a JSON Schema for the model, and an Effect that runs the call.
import { Schema, type Effect } from "effect";

/** Tool arguments, decoded at the trust boundary between the model and the host. */
export const ToolArgs = Schema.Record(Schema.String, Schema.Json);

export type ToolArgs = typeof ToolArgs.Type;

/** What a tool call gives back to the model. */
export interface ToolOutput {
    readonly text: string;
    readonly isError: boolean;
    /** Ask the loop to end the run after this round of tool calls. */
    readonly terminate: boolean;
    /**
     * The call may have had its effect, and nobody knows: its answer was lost, such as when the connection to the
     * tool server broke during the call. The host records such a call for a person to check.
     */
    readonly unknownOutcome?: boolean;
}

/** A tool that the agent loop can offer to the model and run. */
export interface AgentTool {
    readonly name: string;
    readonly description: string;
    /** The JSON Schema of the arguments, as the model sees it. */
    readonly parameters: Readonly<Record<string, Schema.Json>>;
    /** The tool's own claim that it only reads, such as the MCP `readOnlyHint` annotation. */
    readonly readOnlyHint: boolean;
    /**
     * Run the call. A failure is a result with `isError`, not a failed Effect. `call` names the call, for a tool
     * whose own records need its id (such as the calls a script makes).
     */
    readonly run: (
        args: ToolArgs,
        call?: ToolCallRef
    ) => Effect.Effect<ToolOutput>;
}

/** The identity of a tool call, as `run` may need it. */
export interface ToolCallRef {
    readonly id: string;
}

/** Cut the middle of a text that is over `max` characters, and say so. */
export const bounded = (text: string, max: number): string => {
    if (text.length <= max) return text;

    const half = Math.floor(max / 2);

    return `${text.slice(0, half)}\n… ${text.length - max} characters cut from the middle …\n${text.slice(-half)}`;
};

/** What a model reads after a result that was cut: how to get the part it did not see. */
export const CUT_NOTICE =
    "[The host cut this result: it was too long to keep. Ask for less (a narrower query, a shorter time range, fewer fields), or read and filter it in a haumea_code script.]";

/**
 * A tool result as a history may keep it: at most about `max` characters, with the start and the end kept (dsh's
 * tool-result pruner, pi's `truncate`). A result that stays whole is not changed.
 */
export const capped = (output: ToolOutput, max: number): ToolOutput =>
    output.text.length <= max
        ? output
        : { ...output, text: `${bounded(output.text, max)}\n${CUT_NOTICE}` };

/** A successful result. */
export const textOutput = (text: string): ToolOutput => ({
    text,
    isError: false,
    terminate: false,
});

/** A failed result that the model sees as an error. */
export const errorOutput = (text: string): ToolOutput => ({
    text,
    isError: true,
    terminate: false,
});
