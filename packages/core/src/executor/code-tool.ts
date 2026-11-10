// `haumea_code` (pi's code mode): the agent writes a short JavaScript program that calls its tools in a QuickJS
// sandbox. Each `tools.<name>()` inside takes the same path as a normal call: owns, authorize (tier, Approval),
// the Journal's intent, the run, the outcome. The script gives the agent no power its tools do not have.
import {
    CodemodeSourceError,
    parseCodemodeSource,
    type CodemodeWasmModule,
} from "@earendil-works/pi-codemode";
import { Clock, Effect, Option, Schema } from "effect";
import type { Journal } from "../agent/journal.ts";
import type { LoopHooks } from "../agent/loop.ts";
import { errorOutput, type AgentTool, type ToolOutput } from "../agent/tool.ts";
import { scriptCalls, type CodeSession } from "./code-calls.ts";
import { formatScriptResult } from "./code-output.ts";
import { runScript, type CodeSettings } from "./code-sandbox.ts";
import { CODE_TOOL } from "./host-tool.ts";

const CodeArgs = Schema.Struct({ code: Schema.String });

/**
 * The code tool of a session. `hooks` are the session's own loop hooks, so an inner call is authorized, recorded and
 * run as a top-level one; `tools` are the MCP tools (host tools cannot be called from a script).
 */
export const codeTool = (
    session: CodeSession,
    hooks: LoopHooks,
    tools: ReadonlyMap<string, AgentTool>,
    journal: Journal["Service"],
    wasm: Promise<CodemodeWasmModule>,
    settings: CodeSettings
): AgentTool => ({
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

            const { scriptTools, calls } = scriptCalls({
                session,
                hooks,
                tools,
                journal,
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

            // A call still running when the script ended was cut: its row says so.
            for (const row of result.calls) {
                if (row.status !== "cancelled") continue;

                const cut = calls.find(
                    (entry) => entry.name === row.name && entry.status === "ok"
                );

                if (cut === undefined)
                    calls.push({
                        id: "-",
                        name: row.name,
                        status: "cancelled",
                        durationMs: 0,
                    });
            }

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
