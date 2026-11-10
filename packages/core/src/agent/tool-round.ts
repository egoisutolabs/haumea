// One tool call of a round: an unreadable or unknown call gets an error result, an allowed one runs, a long result is cut.
import { Effect, Option } from "effect";
import { decodeArgs } from "./messages.ts";
import type { AgentSpec, LoopHooks, ToolCall } from "./run-types.ts";
import { capped, errorOutput, type ToolOutput } from "./tool.ts";

/** The result of a call whose arguments the host could not read. The call does not run. */
export const invalidArguments = (name: string): string =>
    `Invalid arguments for tool "${name}": the arguments must be one JSON object. The call did not run. Call the tool again with valid arguments.`;

/** A tool call as the model's answer carries it, before its arguments are decoded. */
interface CalledPart {
    readonly id: string;
    readonly name: string;
    readonly params: unknown;
}

/** The tool rounds of one run: read the calls of an answer, then run them as the spec says. */
export const toolRounds = (spec: AgentSpec, hooks: LoopHooks) => {
    const byName = new Map(spec.tools.map((tool) => [tool.name, tool]));
    // The arguments of a call that did not decode: the call gets an error result and does not run.
    const invalid = new Set<string>();

    const kept = (output: ToolOutput): ToolOutput =>
        spec.maxResultChars === undefined
            ? output
            : capped(output, spec.maxResultChars);

    const execute = (call: ToolCall): Effect.Effect<ToolOutput> => {
        if (invalid.has(call.id))
            return Effect.succeed(errorOutput(invalidArguments(call.name)));

        const tool = byName.get(call.name);

        if (tool === undefined)
            return Effect.succeed(errorOutput(`Unknown tool ${call.name}.`));

        return hooks.beforeToolCall(call, tool).pipe(
            Effect.flatMap((verdict) =>
                verdict.allowed
                    ? hooks.runTool(call, tool)
                    : Effect.succeed(errorOutput(verdict.reason))
            ),
            Effect.map(kept)
        );
    };

    return {
        /** The calls of one answer, with decoded arguments. */
        read: (parts: ReadonlyArray<CalledPart>) =>
            parts.map((part): ToolCall => {
                const args = decodeArgs(part.params);

                if (Option.isNone(args)) invalid.add(part.id);

                return {
                    id: part.id,
                    name: part.name,
                    args: Option.getOrElse(args, () => ({})),
                };
            }),
        /** The results of one round, in the order of the calls. */
        run: (calls: ReadonlyArray<ToolCall>) =>
            Effect.forEach(calls, execute, {
                concurrency:
                    spec.toolExecution === "parallel" ? "unbounded" : 1,
            }),
    };
};
