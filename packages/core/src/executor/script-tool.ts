// `haumea_run_script`: run a stored script by name. The run is a tool call of its own (`script:<name>`) under the
// Policy: its tier comes from the tool rules (`confirm` without one), its intent records the script's hash, and every
// `tools.<name>()` inside takes the normal path of a script's call (`code/tool.ts`). A script runs only at the version
// a person stored.
import { parseCodemodeSource } from "@earendil-works/pi-codemode";
import { Clock, Effect, Option, Schema } from "effect";
import type { ToolCall } from "../agent/loop.ts";
import {
    type AgentTool,
    ToolArgs,
    type ToolOutput,
    errorOutput,
} from "../agent/tool.ts";
import {
    scriptCalls,
    formatScriptResult,
    type ScriptHost,
} from "./code/tool.ts";
import { runScript } from "./code/sandbox.ts";
import type { StoredScript } from "./stored-scripts.ts";
import { RUN_SCRIPT_TOOL } from "./host/tool.ts";

/** The tool name a stored script runs under, for the Policy's tool rules: `script:<name>`. */
export const scriptToolName = (name: string): string => `script:${name}`;

/** The stored script as a tool of its own: running it is the call, with the inner calls hanging off its id. */
export const runnerOf = ({
    session,
    hooks,
    tools,
    record,
    wasm,
    settings,
    script,
    args,
    outer,
}: ScriptHost & {
    readonly script: StoredScript;
    /** The arguments of this run, as the agent gave them. */
    readonly args: ToolArgs;
    /** The id of the run's own tool call: the inner calls hang off it. */
    readonly outer: string;
}): AgentTool => ({
    name: scriptToolName(script.name),
    description: script.description,
    parameters: script.args,
    readOnlyHint: false,
    run: () =>
        Effect.gen(function* () {
            const parsed = parseCodemodeSource(script.source);

            const timeoutMs = Math.min(
                parsed.options.timeoutMs ?? settings.timeoutSeconds * 1000,
                settings.maxTimeoutSeconds * 1000
            );

            const started = yield* Clock.currentTimeMillis;

            const { scriptTools, calls, cut } = scriptCalls({
                ...record,
                session,
                hooks,
                tools,
                outer,
                maxCalls: settings.maxCalls,
            });

            // RunArgs decoded a JSON object; the stored args schema describes the expected fields to the model.
            const source = `const args = ${JSON.stringify(args)};\n${parsed.code}`;

            const result = yield* runScript(
                wasm,
                source,
                scriptTools,
                timeoutMs
            );

            // A call still running when the script ended was cut.
            yield* cut;

            const output: ToolOutput = {
                text: `Script ${script.name} (${script.hash})\n${formatScriptResult(
                    result,
                    calls,
                    (yield* Clock.currentTimeMillis) - started,
                    settings.maxOutputChars
                )}`,
                isError: !result.ok,
                terminate: false,
            };

            return output;
        }),
});

const RunArgs = Schema.Struct({
    name: Schema.String,
    args: Schema.optionalKey(ToolArgs),
});

/** `haumea_run_script`: run a stored script by name, as the tool call `script:<name>` under the Policy. */
export const scriptTool = ({
    scripts,
    ...host
}: ScriptHost & {
    /** The stored scripts an agent can run by name. */
    readonly scripts: ReadonlyArray<StoredScript>;
}): AgentTool => ({
    name: RUN_SCRIPT_TOOL,
    description: `Run a stored script by name, with its arguments. The scripts are listed in the system prompt; a person reviewed them, and the Policy decides whether a run needs an approval. Inside, the script calls your tools as you would; each call gets an id you can cite as evidence.`,
    parameters: {
        type: "object",
        properties: {
            name: {
                type: "string",
                description: "The script's name, as listed.",
            },
            args: {
                type: "object",
                description: "Its arguments, as its args schema says.",
            },
        },
        required: ["name"],
    },
    readOnlyHint: false,
    run: (rawArgs, call) =>
        Effect.gen(function* () {
            const decoded = Schema.decodeUnknownOption(RunArgs)(rawArgs);

            if (Option.isNone(decoded))
                return errorOutput(
                    "haumea_run_script needs a name, and args as an object."
                );

            const { name } = decoded.value;
            const args = decoded.value.args ?? {};
            const script = scripts.find((entry) => entry.name === name);

            if (script === undefined)
                return errorOutput(
                    `No stored script is named "${name}". The system prompt lists them.`
                );

            const outer = call?.id ?? `script:${Date.now()}`;

            // The run is one tool call of its own: the session's hooks authorize and record it, as any call.
            const asCall: ToolCall = {
                id: outer,
                name: scriptToolName(name),
                args: { ...args, script_hash: script.hash },
            };

            const asTool = runnerOf({ ...host, script, args, outer });

            const permission = yield* host.hooks.beforeToolCall(asCall, asTool);

            if (!permission.allowed)
                return errorOutput(`Not run: ${permission.reason}`);

            return yield* host.hooks.runTool(asCall, asTool);
        }),
});
