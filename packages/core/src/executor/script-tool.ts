// `haumea_run_script`: run a stored script by name. The run is a tool call of its own (`script:<name>`) under the
// Policy: its tier comes from the tool rules (`confirm` without one), its intent records the script's hash, and every
// `tools.<name>()` inside takes the normal path (`code-calls.ts`). A script runs only at the version a person stored.
import type { CodemodeWasmModule } from "@earendil-works/pi-codemode";
import { Effect, Option, Schema } from "effect";
import type { Journal } from "../agent/journal.ts";
import type { LoopHooks, ToolCall } from "../agent/loop.ts";
import { errorOutput, ToolArgs, type AgentTool } from "../agent/tool.ts";
import type { CodeSession } from "./code-calls.ts";
import type { CodeSettings } from "./code-sandbox.ts";
import { RUN_SCRIPT_TOOL } from "./host-tool.ts";
import { runnerOf, scriptToolName } from "./script-runner.ts";
import type { StoredScript } from "./stored-scripts.ts";

export { scriptToolName } from "./script-runner.ts";

const RunArgs = Schema.Struct({
    name: Schema.String,
    args: Schema.optionalKey(ToolArgs),
});

export const scriptTool = (
    session: CodeSession,
    hooks: LoopHooks,
    tools: ReadonlyMap<string, AgentTool>,
    journal: Journal["Service"],
    wasm: Promise<CodemodeWasmModule>,
    settings: CodeSettings,
    scripts: ReadonlyArray<StoredScript>
): AgentTool => ({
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

            const asTool = runnerOf(
                session,
                hooks,
                tools,
                journal,
                wasm,
                settings,
                script,
                args,
                outer
            );

            const verdict = yield* hooks.beforeToolCall(asCall, asTool);

            if (!verdict.allowed)
                return errorOutput(`Not run: ${verdict.reason}`);

            return yield* hooks.runTool(asCall, asTool);
        }),
});
