// The calls that a host tool makes for the agent: a script's `tools.<name>()` or a helper's tool call. Each one takes
// the path of a top-level call through the session's own hooks (owns, authorize, the Journal's intent, the run, the
// outcome), with the id `<ticket>/<outer call>:<n>`, so it is recorded and citable as evidence. Thus a script or a
// helper gives the agent no power its tools do not have.
import { Clock, Effect } from "effect";
import type { Journal } from "../agent/journal.ts";
import type { LoopHooks, ToolCall } from "../agent/loop.ts";
import { errorOutput, type AgentTool, type ToolArgs } from "../agent/tool.ts";
import type { HostSession } from "./host/tool.ts";
import type { Uncertain } from "./runtime.ts";

/** The text of a call that the end of its script or helper cut before its outcome. */
const CUT_BY_END =
    "interrupted: the script or helper that made this call ended before the call did. It may or may not have taken effect.";

/** The session as an inner call sees it: the Ticket, and the marker of the call that runs now. */
export interface CodeSession extends HostSession {
    tool: { readonly name: string; readonly since: number } | undefined;
}

/** One inner call, as the result of its host tool lists it. */
export interface InnerCall {
    readonly id: string;
    readonly name: string;
    readonly status: "ok" | "error" | "cancelled";
    readonly durationMs: number;
}

/** What the inner calls of one host tool call need. */
export interface InnerCallsOptions {
    readonly session: CodeSession;
    readonly hooks: LoopHooks;
    readonly journal: Journal["Service"];
    /** The id of the host tool's own call; the inner ids hang off it. */
    readonly outer: string;
    /** Keep calls whose effect is unknown on the Ticket, for a person to check (invariant 5). */
    readonly uncertain: (cut: ReadonlyArray<Uncertain>) => Effect.Effect<void>;
}

/**
 * The inner calls of one host tool call: `run` makes the `n`th one, and `calls` lists those made (filled as they
 * run). A refused call answers the host's reason as an error. The host tool runs `cut` when its script or helper
 * ended.
 */
export const innerCalls = (options: InnerCallsOptions) => {
    const { session, hooks, journal, outer } = options;
    const calls: Array<InnerCall> = [];
    const marker = session.tool;
    // The calls that started and did not end yet, by id. One that is still here at the end was cut.
    const open = new Map<string, string>();

    const run = (tool: AgentTool, n: number, args: ToolArgs) =>
        Effect.gen(function* () {
            const id = `${session.ticket.id}/${outer}:${n}`;
            const call: ToolCall = { id, name: tool.name, args };

            open.set(id, tool.name);

            const permission = yield* hooks.beforeToolCall(call, tool);

            if (!permission.allowed) {
                open.delete(id);
                calls.push({
                    id,
                    name: tool.name,
                    status: "error",
                    durationMs: 0,
                });

                return errorOutput(permission.reason);
            }

            const at = yield* Clock.currentTimeMillis;

            const output = yield* hooks.runTool(call, tool).pipe(
                Effect.ensuring(
                    Effect.sync(() => {
                        // The inner hook cleared the marker of the running call; the host tool still runs.
                        session.tool = marker;
                    })
                )
            );

            open.delete(id);
            calls.push({
                id,
                name: tool.name,
                status: output.isError ? "error" : "ok",
                durationMs: (yield* Clock.currentTimeMillis) - at,
            });

            return output;
        });

    /**
     * Account for the calls that the end of the script or helper cut. Each is listed as `cancelled` under its own
     * id. One with an intent ran: a write among them may have taken effect, so the Ticket keeps it as unknown
     * before it gets its result (a crash between the two finds it again). A stop of the whole run does not come
     * here: it finds the same intents without an outcome (`interruptCutCalls`).
     */
    const cut = Effect.gen(function* () {
        const left = Array.from(open);

        open.clear();

        const intents = yield* Effect.forEach(left, ([id]) =>
            journal.intent(session.ticket.id, id)
        );

        const unknown = intents.flatMap((intent) =>
            intent?.replay === "unsafe"
                ? [{ callId: intent.id, tool: intent.tool }]
                : []
        );

        if (unknown.length > 0) yield* options.uncertain(unknown);

        yield* Effect.forEach(
            intents,
            (intent) =>
                intent === undefined
                    ? Effect.void
                    : journal.finish(
                          intent.id,
                          errorOutput(CUT_BY_END),
                          intent.ticketId
                      ),
            { discard: true }
        );

        for (const [id, name] of left)
            calls.push({ id, name, status: "cancelled", durationMs: 0 });
    });

    return { run, calls, cut };
};

/** The inner calls as a result lists them, for the agent to cite. */
export const callList = (calls: ReadonlyArray<InnerCall>): string =>
    calls.length === 0
        ? "No tool calls were made."
        : `Tool calls (cite a call id as evidence; a failed one is not undone):\n${calls
              .map((call) => `[call ${call.id}] ${call.name}: ${call.status}`)
              .join("\n")}`;
