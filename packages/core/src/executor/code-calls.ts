// The calls a script makes, for the sandbox: each `tools.<name>()` of a `haumea_code` or stored script is an inner
// call (`inner-calls.ts`), so it is checked and recorded as a top-level one and citable as evidence.
import type { CodemodeTool } from "@earendil-works/pi-codemode";
import { Effect, Option, Schema } from "effect";
import { ToolArgs, type AgentTool } from "../agent/tool.ts";
import { isHostTool } from "./host-tool.ts";
import { innerCalls, type InnerCallsOptions } from "./inner-calls.ts";

export type { CodeSession } from "./inner-calls.ts";

export interface ScriptCallsOptions extends InnerCallsOptions {
    readonly tools: ReadonlyMap<string, AgentTool>;
    readonly maxCalls: number;
}

/** What a script tool needs to record its inner calls: the Journal, and the Ticket's list of unknown calls. */
export type CallRecord = Pick<InnerCallsOptions, "journal" | "uncertain">;

/**
 * The tools of one script run, for the sandbox, the list of the calls it made (filled as they run), and `cut` for
 * the end of the run. A host tool is not a script's tool. A refused or failed call is an `Error` in the script, with the host's text.
 */
export const scriptCalls = (options: ScriptCallsOptions) => {
    const { tools, maxCalls } = options;
    const { run: inner, calls, cut } = innerCalls(options);
    let count = 0;

    const scriptTools: Array<CodemodeTool> = Array.from(tools.values())
        .filter((tool) => !isHostTool(tool.name))
        .map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.parameters,
            execute: (innerArgs, context) => {
                count += 1;

                if (count > maxCalls)
                    return Promise.reject(
                        new Error(
                            `the script made more than ${maxCalls} tool calls`
                        )
                    );

                // The sandbox gives the arguments after a JSON round trip: decode them at this boundary.
                const decodedArgs = Option.getOrElse(
                    Schema.decodeUnknownOption(ToolArgs)(innerArgs),
                    (): ToolArgs => ({})
                );

                return Effect.runPromise(inner(tool, count, decodedArgs), {
                    signal: context.signal,
                }).then((output) => {
                    if (output.isError) throw new Error(output.text);

                    return output.text;
                });
            },
        }));

    return { scriptTools, calls, cut };
};
