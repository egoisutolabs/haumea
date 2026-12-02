// The sandbox of `haumea_code`: pi's code mode (`@earendil-works/pi-codemode`, QuickJS in a worker thread). A script
// sees only `tools.<name>()`; no Node, file system, network or timers. The limits and the tool declarations the
// model reads live here too.
import {
    CodemodeSandbox,
    loadQuickJSWasm,
    renderDeclarations,
    type CodemodeResult,
    type CodemodeTool,
    type CodemodeWasmModule,
} from "@earendil-works/pi-codemode";
import { Effect } from "effect";
import type { AgentTool } from "../../agent/tool.ts";

/** The limits of a script, from `agents.code` in the config. */
export interface CodeSettings {
    /** The deadline of a script, tool time included, unless its `// @options` line asks for another. */
    readonly timeoutSeconds: number;
    /** The longest deadline a script may ask for. A `confirm` call inside a script waits within it. */
    readonly maxTimeoutSeconds: number;
    /** Tool calls one script may make. */
    readonly maxCalls: number;
    /** Characters of the script's result the model gets; the middle is cut beyond it. */
    readonly maxOutputChars: number;
}

/** The limits of a script when the config sets none. */
export const DEFAULT_CODE_SETTINGS: CodeSettings = {
    timeoutSeconds: 120,
    maxTimeoutSeconds: 1800,
    maxCalls: 50,
    maxOutputChars: 40_000,
};

/** The QuickJS VM may allocate this much. */
const MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;

/** Characters of tool declarations the system prompt carries (pi: a 3,000-token budget). */
const DECLARATIONS_CHARS = 12_000;

/** Load the QuickJS module once; every script shares it. */
export const quickJs = (): Promise<CodemodeWasmModule> => loadQuickJSWasm();

/**
 * Run one script with the given tools, each `execute` answering a `tools.<name>()` call. The sandbox is one per
 * script and closes with it, so a script that ends with calls in flight aborts them (their `signal`).
 */
export const runScript = (
    wasm: Promise<CodemodeWasmModule>,
    source: string,
    tools: ReadonlyArray<CodemodeTool>,
    timeoutMs: number
): Effect.Effect<CodemodeResult> =>
    Effect.promise(async (signal) => {
        const sandbox = new CodemodeSandbox({
            wasm,
            tools: [...tools],
            timeoutMs,
            memoryLimitBytes: MEMORY_LIMIT_BYTES,
        });

        try {
            return await sandbox.execute(source, { signal });
        } finally {
            await sandbox.close();
        }
    });

/**
 * The tools a script can call, as TypeScript declarations for the system prompt (pi's `codemode` section). Within
 * the budget, cheapest first; the rest are named, so the model knows they exist.
 */
export const scriptDeclarations = (tools: ReadonlyArray<AgentTool>): string => {
    const sorted = [...tools].sort(
        (left, right) => declaredSize(left) - declaredSize(right)
    );

    const shown: Array<AgentTool> = [];
    let used = 0;

    for (const tool of sorted) {
        const size = declaredSize(tool);

        if (used + size > DECLARATIONS_CHARS) break;

        shown.push(tool);
        used += size;
    }

    const rest = sorted.slice(shown.length).map((tool) => tool.name);

    const declared = renderDeclarations({
        tools: shown.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.parameters,
            outputSchema: { type: "string" },
            execute: () => undefined,
        })),
    });

    return rest.length === 0
        ? declared
        : `${declared}\n// Also callable, declared as (args: unknown) => Promise<string>: ${rest.join(", ")}`;
};

const declaredSize = (tool: AgentTool): number =>
    tool.name.length +
    tool.description.length +
    JSON.stringify(tool.parameters).length;
