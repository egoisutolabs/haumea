// The calls a script makes: each `tools.<name>()` of a `haumea_code` or stored script takes the path of a top-level
// call through the session's own hooks (owns, authorize, the Journal's intent, the run, the outcome), with the id
// `<ticket>/<script call>:<n>`, so it is recorded and citable as evidence.
import type { CodemodeTool } from "@earendil-works/pi-codemode";
import { Clock, Effect, Option, Schema } from "effect";
import type { Journal } from "../agent/journal.ts";
import type { LoopHooks, ToolCall } from "../agent/loop.ts";
import { errorOutput, ToolArgs, type AgentTool } from "../agent/tool.ts";
import type { ScriptCall } from "./code-output.ts";
import { isHostTool, type HostSession } from "./host-tool.ts";

/** The text of a call that the script's end cut before its outcome. */
const CUT_BY_SCRIPT_END =
    "interrupted: the script ended before this call did. It may or may not have taken effect.";

/** The session as a script tool sees it: the Ticket, and the marker of the call that runs now. */
export interface CodeSession extends HostSession {
    tool: { readonly name: string; readonly since: number } | undefined;
}

export interface ScriptCallsOptions {
    readonly session: CodeSession;
    readonly hooks: LoopHooks;
    readonly tools: ReadonlyMap<string, AgentTool>;
    readonly journal: Journal["Service"];
    /** The id of the script's own call; the inner ids hang off it. */
    readonly outer: string;
    readonly maxCalls: number;
}

/**
 * The tools of one script run, for the sandbox, and the list of the calls it made (filled as they run). A host tool
 * is not a script's tool. A refused or failed call is an `Error` in the script, with the host's text.
 */
export const scriptCalls = (options: ScriptCallsOptions) => {
    const { session, hooks, tools, journal, outer, maxCalls } = options;
    const calls: Array<ScriptCall> = [];
    const marker = session.tool;
    let count = 0;

    const inner = (tool: AgentTool, n: number, innerArgs: ToolArgs) =>
        Effect.gen(function* () {
            const id = `${session.ticket.id}/${outer}:${n}`;

            const innerCall: ToolCall = {
                id,
                name: tool.name,
                args: innerArgs,
            };

            const verdict = yield* hooks.beforeToolCall(innerCall, tool);

            if (!verdict.allowed) {
                calls.push({
                    id,
                    name: tool.name,
                    status: "error",
                    durationMs: 0,
                });

                return errorOutput(verdict.reason);
            }

            const at = yield* Clock.currentTimeMillis;

            const output = yield* hooks.runTool(innerCall, tool).pipe(
                // The script ended first: the call's intent, if written, gets its cut outcome.
                Effect.onInterrupt(() =>
                    Effect.flatMap(journal.intent(id), (intent) =>
                        intent === undefined
                            ? Effect.void
                            : journal.finish(id, errorOutput(CUT_BY_SCRIPT_END))
                    )
                ),
                Effect.ensuring(
                    Effect.sync(() => {
                        // The inner hook cleared the marker of the running call; the script still runs.
                        session.tool = marker;
                    })
                )
            );

            calls.push({
                id,
                name: tool.name,
                status: output.isError ? "error" : "ok",
                durationMs: (yield* Clock.currentTimeMillis) - at,
            });

            return output;
        });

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

    return { scriptTools, calls };
};
