// `haumea_code` (pi's code mode): the agent writes a short JavaScript program that calls its tools in a QuickJS
// sandbox. Each `tools.<name>()` inside is an inner call (`inner-calls.ts`) and takes the same path as a normal call:
// owns, authorize (tier, Approval), the Journal's intent, the run, the outcome. The script gives the agent no power its
// tools do not have. The model reads the run's output items, return value and error, and every tool call with its id,
// so the agent can cite a call as evidence (a port of pi's `codemode/output.ts`, without images and files).
import {
    type CodemodeTool,
    type CodemodeResult,
    CodemodeSourceError,
    parseCodemodeSource,
    type CodemodeWasmModule,
} from "@earendil-works/pi-codemode";
import { Effect, Option, Schema, Clock } from "effect";
import {
    ToolArgs,
    type AgentTool,
    bounded,
    errorOutput,
    type ToolOutput,
} from "../../agent/tool.ts";
import {
    innerCalls,
    type InnerCallsOptions,
    callList,
    type InnerCall,
    type CodeSession,
} from "../inner-calls.ts";
import type { LoopHooks } from "../../agent/loop.ts";
import { CODE_TOOL } from "../host/tool.ts";
import { runScript, type CodeSettings } from "./sandbox.ts";

/** The session fields a script reads, kept at this import path. */
export type { CodeSession } from "../inner-calls.ts";

/** What the calls of one script need: the tools it may call, its call limit, and the host tools it may not call. */
export interface ScriptCallsOptions extends InnerCallsOptions {
    readonly tools: ReadonlyMap<string, AgentTool>;
    readonly maxCalls: number;
    readonly hostTools: ReadonlySet<string>;
}

/** What a script tool needs to record its inner calls: the Journal, and the Ticket's list of unknown calls. */
export type CallRecord = Pick<
    ScriptCallsOptions,
    "journal" | "uncertain" | "hostTools"
>;

/**
 * The tools of one script run, for the sandbox, the list of the calls it made (filled as they run), and `cut` for
 * the end of the run. A host tool is not a script's tool. A refused or failed call is an `Error` in the script, with the host's text.
 */
export const scriptCalls = (options: ScriptCallsOptions) => {
    const { tools, maxCalls } = options;
    const { run: inner, calls, cut } = innerCalls(options);
    let count = 0;

    const scriptTools: Array<CodemodeTool> = Array.from(tools.values())
        .filter((tool) => !options.hostTools.has(tool.name))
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

/** One tool call a script made, as the result lists it. */
export type ScriptCall = InnerCall;

const items = (result: CodemodeResult): string => {
    const texts = result.output.flatMap((item) =>
        item.type === "text" && item.console !== true ? [item.text] : []
    );

    const console = result.output.flatMap((item) =>
        item.type === "text" && item.console === true ? [item.text] : []
    );

    const parts = texts.map((text, index) =>
        texts.length > 1
            ? `==> text ${index + 1}/${texts.length} <==\n${text}`
            : text
    );

    if (console.length > 0)
        parts.push(
            `<console_output>\n${console.join("\n")}\n</console_output>`
        );

    return parts.join("\n");
};

const errorText = (result: CodemodeResult): string => {
    if (result.ok) return "";

    const { error } = result;

    switch (error.kind) {
        case "script":
            return `Script error:\n${error.stack ?? `${error.name ?? "Error"}: ${error.message}`}`;
        case "timeout":
            return `Script timed out: ${error.message}`;
        case "aborted":
            return `Script aborted: ${error.message}`;
        default:
            return `Script sandbox failed: ${error.message}`;
    }
};

/** The tool result of a script run. */
export const formatScriptResult = (
    result: CodemodeResult,
    calls: ReadonlyArray<ScriptCall>,
    wallMs: number,
    maxChars: number
): string => {
    const head = `${result.ok ? "Script completed" : "Script failed"}\nWall time ${(wallMs / 1000).toFixed(1)} seconds`;

    const output = items(result);

    const returned =
        result.ok && result.value !== undefined
            ? `return: ${Schema.is(Schema.String)(result.value) ? result.value : JSON.stringify(result.value)}`
            : "";

    const body = [output, returned, errorText(result)]
        .filter((part) => part !== "")
        .join("\n");

    return [
        head,
        body === "" ? "" : `Output:\n${bounded(body, maxChars)}`,
        callList(calls),
    ]
        .filter((part) => part !== "")
        .join("\n\n");
};

/** What a tool that runs a script is built on: the session, its tools and hooks, and the sandbox. */
export interface ScriptHost {
    readonly session: CodeSession;
    /** The session's own loop hooks: an inner call is authorized, recorded and run as a top-level one. */
    readonly hooks: LoopHooks;
    /** The tools a script can call. Host tools are not among them. */
    readonly tools: ReadonlyMap<string, AgentTool>;
    /** Where the inner calls are recorded. */
    readonly record: CallRecord;
    /** The QuickJS module, loaded once for every script. */
    readonly wasm: Promise<CodemodeWasmModule>;
    readonly settings: CodeSettings;
}

const CodeArgs = Schema.Struct({ code: Schema.String });

/**
 * The code tool of a session. `hooks` are the session's own loop hooks, so an inner call is authorized, recorded and
 * run as a top-level one; `tools` are the MCP tools (host tools cannot be called from a script).
 */
export const codeTool = ({
    session,
    hooks,
    tools,
    record,
    wasm,
    settings,
}: ScriptHost): AgentTool => ({
    name: CODE_TOOL,
    description: `Run JavaScript that calls your tools. The input is raw JavaScript, run as an async function body in a sandbox: top-level \`await\` and \`return\` work. No Node, file system, network or timers. \`await tools.<name>({ ...args })\` resolves to the tool's text and rejects with an Error when the call fails or the Policy refuses it; a call that needs an approval waits for it inside the script. \`console.log(...)\`, \`text(value)\` and \`return\` add output. Each call inside gets an id you can cite as evidence. At most ${settings.maxCalls} calls, ${settings.timeoutSeconds} seconds by default; a first line \`// @options: {"timeout_ms": N}\` asks for more (at most ${settings.maxTimeoutSeconds} seconds). The system prompt lists the tools as TypeScript declarations.`,
    parameters: {
        type: "object",
        properties: {
            code: { type: "string", description: "The JavaScript source." },
        },
        required: ["code"],
    },
    readOnlyHint: true,
    run: (args, call) =>
        Effect.gen(function* () {
            const decoded = Schema.decodeUnknownOption(CodeArgs)(args);

            if (Option.isNone(decoded))
                return errorOutput(
                    "haumea_code needs the JavaScript in `code`."
                );

            const parsed = parseSource(decoded.value.code);

            if (!parsed.ok) return errorOutput(parsed.problem);

            const timeoutMs = Math.min(
                parsed.timeoutMs ?? settings.timeoutSeconds * 1000,
                settings.maxTimeoutSeconds * 1000
            );

            const outer = call?.id ?? `code:${Date.now()}`;
            const started = yield* Clock.currentTimeMillis;

            const { scriptTools, calls, cut } = scriptCalls({
                ...record,
                session,
                hooks,
                tools,
                outer,
                maxCalls: settings.maxCalls,
            });

            const result = yield* runScript(
                wasm,
                parsed.code,
                scriptTools,
                timeoutMs
            );

            const wallMs = (yield* Clock.currentTimeMillis) - started;

            // A call still running when the script ended was cut: its row says so, under its own id.
            yield* cut;

            const output: ToolOutput = {
                text: formatScriptResult(
                    result,
                    calls,
                    wallMs,
                    settings.maxOutputChars
                ),
                isError: !result.ok,
                terminate: false,
            };

            return output;
        }),
});

/** The script and its options, or why the source cannot run. */
const parseSource = (
    source: string
):
    | { readonly ok: true; readonly code: string; readonly timeoutMs?: number }
    | { readonly ok: false; readonly problem: string } => {
    try {
        const parsed = parseCodemodeSource(source);

        return parsed.options.timeoutMs === undefined
            ? { ok: true, code: parsed.code }
            : {
                  ok: true,
                  code: parsed.code,
                  timeoutMs: parsed.options.timeoutMs,
              };
    } catch (error) {
        return {
            ok: false,
            problem:
                error instanceof CodemodeSourceError
                    ? `The script cannot run: ${error.message}`
                    : `The script cannot run: ${String(error)}`,
        };
    }
};
