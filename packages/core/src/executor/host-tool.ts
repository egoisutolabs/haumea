// The host tools of a Ticket's agent: their names, the session part they read, and the steps each one shares.
// They pass no tool guard and write no intent: they only read, or ask the Engine through `EngineCalls`.
import { Effect, Schema } from "effect";
import type { AgentState } from "../agent/loop.ts";
import { errorOutput, type AgentTool, type ToolOutput } from "../agent/tool.ts";
import type { Ticket } from "../core/models/ticket.ts";

export const REPORT_TOOL = "haumea_report";

/** What a run reads when a stop or a new Assignment took its Ticket. */
export const NOT_OWNER = "This run no longer owns the Ticket.";

export const THREAD_TOOL = "haumea_thread";

export const HANDBACK_TOOL = "haumea_handback";

export const UNRELATED_TOOL = "haumea_thread_unrelated";

export const FOLLOW_TOOL = "haumea_thread_follow";

export const WATCH_TOOL = "haumea_watch";

export const WATCH_CANCEL_TOOL = "haumea_watch_cancel";

export const SCHEDULE_TOOL = "haumea_schedule";

export const SCHEDULES_TOOL = "haumea_schedules";

export const SCHEDULE_CANCEL_TOOL = "haumea_schedule_cancel";

export const CODE_TOOL = "haumea_code";

export const RUN_SCRIPT_TOOL = "haumea_run_script";

export const REACH_OUT_TOOL = "haumea_reach_out";

export const DELEGATE_TOOL = "haumea_delegate";

export const REMEMBER_TOOL = "haumea_remember";

export const FORGET_TOOL = "haumea_forget";

/** The names of the host tools. Their results are not evidence, and a cut one gets `interrupted`. */
export const HOST_TOOLS: ReadonlySet<string> = new Set([
    REPORT_TOOL,
    THREAD_TOOL,
    HANDBACK_TOOL,
    UNRELATED_TOOL,
    FOLLOW_TOOL,
    WATCH_TOOL,
    WATCH_CANCEL_TOOL,
    SCHEDULE_TOOL,
    SCHEDULES_TOOL,
    SCHEDULE_CANCEL_TOOL,
    CODE_TOOL,
    RUN_SCRIPT_TOOL,
    REACH_OUT_TOOL,
    DELEGATE_TOOL,
    REMEMBER_TOOL,
    FORGET_TOOL,
]);

export const isHostTool = (name: string): boolean => HOST_TOOLS.has(name);

/** The part of an agent session that the host tools read and mark. */
export interface HostSession {
    readonly ticket: Ticket;
    /** The Assignment the session runs. Only its Reports count. */
    readonly assignmentId: string;
    readonly agent: AgentState;
    /** True once the current run made a Report other than `progress`. */
    reported: boolean;
}

/**
 * A host tool: decode the arguments, make the call, and say the answer to the model. Arguments that do not decode
 * get `usage`.
 */
export const hostTool = <A, R>(spec: {
    readonly name: string;
    readonly description: string;
    readonly parameters: AgentTool["parameters"];
    readonly args: Schema.Codec<A>;
    readonly call: (args: A) => Effect.Effect<R>;
    readonly answer: (result: R, args: A) => ToolOutput;
    readonly usage: string;
}): AgentTool => ({
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    readOnlyHint: true,
    run: (args) =>
        Schema.decodeUnknownEffect(spec.args)(args).pipe(
            Effect.flatMap((decoded) =>
                Effect.map(spec.call(decoded), (result) =>
                    spec.answer(result, decoded)
                )
            ),
            Effect.catch(() => Effect.succeed(errorOutput(spec.usage)))
        ),
});
