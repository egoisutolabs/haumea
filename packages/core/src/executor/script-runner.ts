// A stored script as a tool call of its own: the name it runs under for the Policy, and the run in the sandbox.
import {
    parseCodemodeSource,
    type CodemodeWasmModule,
} from "@earendil-works/pi-codemode";
import { Clock, Effect } from "effect";
import type { LoopHooks } from "../agent/loop.ts";
import type { AgentTool, ToolArgs, ToolOutput } from "../agent/tool.ts";
import {
    scriptCalls,
    type CallRecord,
    type CodeSession,
} from "./code-calls.ts";
import { formatScriptResult } from "./code-output.ts";
import { runScript, type CodeSettings } from "./code-sandbox.ts";
import type { StoredScript } from "./stored-scripts.ts";

/** The tool name a stored script runs under, for the Policy's tool rules: `script:<name>`. */
export const scriptToolName = (name: string): string => `script:${name}`;

/** The stored script as a tool of its own: running it is the call, with the inner calls hanging off its id. */
export const runnerOf = (
    session: CodeSession,
    hooks: LoopHooks,
    tools: ReadonlyMap<string, AgentTool>,
    record: CallRecord,
    wasm: Promise<CodemodeWasmModule>,
    settings: CodeSettings,
    script: StoredScript,
    args: ToolArgs,
    outer: string
): AgentTool => ({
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
