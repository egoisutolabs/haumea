// What the model reads of a script's run (a port of pi's `codemode/output.ts`, without images and files): the output
// items, the return value, the error, and every tool call with its id, so the agent can cite a call as evidence.
import type { CodemodeResult } from "@earendil-works/pi-codemode";
import { Schema } from "effect";
import { bounded } from "../agent/tool.ts";

/** One tool call a script made, as the result lists it. */
export interface ScriptCall {
    readonly id: string;
    readonly name: string;
    readonly status: "ok" | "error" | "cancelled";
    readonly durationMs: number;
}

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

    const made =
        calls.length === 0
            ? "No tool calls were made."
            : `Tool calls (cite a call id as evidence; a failed one is not undone):\n${calls
                  .map(
                      (call) => `[call ${call.id}] ${call.name}: ${call.status}`
                  )
                  .join("\n")}`;

    const body = [output, returned, errorText(result)]
        .filter((part) => part !== "")
        .join("\n");

    return [
        head,
        body === "" ? "" : `Output:\n${bounded(body, maxChars)}`,
        made,
    ]
        .filter((part) => part !== "")
        .join("\n\n");
};
