// The watch tools of a Ticket's agent (as Claude Code's Monitor): ask the host to poll a read-only tool until a
// condition holds, then end the run; the result comes back as one Input. Or cancel a watch.
import { Effect, Schema } from "effect";
import { errorOutput, textOutput, type AgentTool } from "../agent/tool.ts";
import { Condition } from "../core/models/watch.ts";
import type { Channels, PolicySource } from "../core/ports.ts";
import {
    MAX_MINUTES,
    MAX_WATCHES,
    MIN_EVERY,
} from "../core/lifecycle/watches.ts";
import type { EngineCalls } from "./engine-calls.ts";
import { tierOf } from "./guard.ts";
import {
    hostTool,
    isHostTool,
    WATCH_CANCEL_TOOL,
    WATCH_TOOL,
    type HostSession,
} from "./host-tool.ts";

const WatchArgs = Schema.Struct({
    tool: Schema.String,
    args: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    every: Schema.Number,
    until: Schema.optionalKey(Condition),
    minutes: Schema.optionalKey(Schema.Number),
    note: Schema.String,
});

const CancelArgs = Schema.Struct({ watch_id: Schema.String });

/** The default length of a watch, in minutes. */
const DEFAULT_MINUTES = 60;

const condition = {
    type: "object",
    description:
        'A condition on the result. On a JSON result: {"path": "a.b", "equals": v}, {"path": ..., "in": [v, ...]}, {"path": ..., "exists": true}. On any result: {"contains": "text"}, {"changed": true} (differs from the first poll). Combine with {"all": [...]} or {"any": [...]}. A path is dot keys and list indexes, such as "jobs.0.conclusion".',
};

/** The watch tools of a session. A watch polls only a tool whose tier is `read` now; the host checks it again before each poll. */
export const watchTools = (
    session: HostSession,
    calls: EngineCalls["Service"],
    tools: ReadonlyMap<string, AgentTool>,
    /** Gives the Policy to the tier check. */
    withPolicy: <A>(
        effect: Effect.Effect<A, never, PolicySource | Channels>
    ) => Effect.Effect<A>
): ReadonlyArray<AgentTool> => [
    hostTool({
        name: WATCH_TOOL,
        description: `Ask the host to poll a read-only tool for you, such as a build's status, until a condition holds. Then end your run (report waiting, or ready if the work is done): the result comes to you as one message, with the id of the last call for evidence. Without "until", the watch ends at its time with the last result ("check again in N minutes"). Polls are at least ${MIN_EVERY} seconds apart; a watch lasts at most ${MAX_MINUTES} minutes; at most ${MAX_WATCHES} at a time.`,
        parameters: {
            type: "object",
            properties: {
                tool: {
                    type: "string",
                    description: "The tool to poll, one of yours.",
                },
                args: { type: "object", description: "Its arguments." },
                every: {
                    type: "number",
                    description: "Seconds between polls.",
                },
                until: condition,
                minutes: {
                    type: "number",
                    description: `How long to watch. The default is ${DEFAULT_MINUTES}.`,
                },
                note: {
                    type: "string",
                    description:
                        "What the watch is for, such as: the deploy build I started.",
                },
            },
            required: ["tool", "every", "note"],
        },
        args: WatchArgs,
        call: (args) =>
            Effect.gen(function* () {
                const tool = tools.get(args.tool);

                if (tool === undefined || isHostTool(args.tool))
                    return errorOutput(
                        `Not set: ${args.tool} is not a tool you can watch.`
                    );

                const tier = yield* withPolicy(
                    tierOf(session.ticket, tool.name, args.args ?? {})
                );

                if (tier !== "read")
                    return errorOutput(
                        `Not set: watches only read, and the Policy makes ${tool.name} ${tier}.`
                    );

                const until = args.until;

                const base = {
                    tool: tool.name,
                    args: args.args ?? {},
                    every: args.every,
                    minutes: args.minutes ?? DEFAULT_MINUTES,
                    note: args.note,
                };

                const set = yield* calls.watch(
                    session.ticket.id,
                    until === undefined ? base : { ...base, until }
                );

                return "id" in set
                    ? textOutput(
                          `Watch ${set.id} is set. You get its result as a message. You can end your run.`
                      )
                    : errorOutput(`Not set: ${set.refused}.`);
            }),
        answer: (output) => output,
        usage: "haumea_watch needs a tool, every (seconds) and a note; until must be a condition.",
    }),
    hostTool({
        name: WATCH_CANCEL_TOOL,
        description: "Cancel one of your watches.",
        parameters: {
            type: "object",
            properties: { watch_id: { type: "string" } },
            required: ["watch_id"],
        },
        args: CancelArgs,
        call: (args) => calls.cancelWatch(session.ticket.id, args.watch_id),
        answer: (done) =>
            done
                ? textOutput("Cancelled.")
                : errorOutput("Not cancelled: this Ticket has no such watch."),
        usage: "haumea_watch_cancel needs a watch_id.",
    }),
];
