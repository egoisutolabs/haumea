// The report tool: the agent says the state of its Ticket. This file holds the arguments in their form for the model,
// the Report they make, and the tool. A `ready` rests on evidence the host checks first (`evidence.ts`).
import { Schema, Effect, Ref } from "effect";
import { ReportState } from "../core/models/report.ts";
import type { ReportInput } from "../core/ports.ts";
import { errorOutput, type AgentTool, type ToolOutput } from "../agent/tool.ts";
import type { Journal } from "../agent/journal.ts";
import type { EngineCalls } from "./engine-calls.ts";
import { recordedCalls, described, evidenceProblem } from "./evidence.ts";
import { hostTool, REPORT_TOOL, type HostSession } from "./host/tool.ts";

/** The arguments of `haumea_report`. */
export const ReportArgs = Schema.Struct({
    state: ReportState,
    text: Schema.String,
    evidence: Schema.optionalKey(
        Schema.Array(
            Schema.Struct({
                call_id: Schema.String,
                claim: Schema.String,
                quote: Schema.optionalKey(Schema.String),
            })
        )
    ),
    unchecked: Schema.optionalKey(Schema.String),
    verify: Schema.optionalKey(
        Schema.Struct({
            thread_key: Schema.String,
            minutes: Schema.optionalKey(Schema.Number),
        })
    ),
});

/** The Report of the tool's arguments. Evidence and what was not checked go only with `ready`. */
export const toReportInput = (args: typeof ReportArgs.Type): ReportInput => {
    const base: ReportInput = { state: args.state, text: args.text };

    if (args.state !== "ready") return base;

    // A missing quote stays missing: the check refuses the entry and says why.
    const evidence = (args.evidence ?? []).map((entry) => ({
        callId: entry.call_id,
        claim: entry.claim,
        quote: (entry.quote ?? "").trim(),
    }));

    const unchecked = (args.unchecked ?? "").trim();
    const withEvidence = evidence.length === 0 ? base : { ...base, evidence };

    const withUnchecked =
        unchecked === "" ? withEvidence : { ...withEvidence, unchecked };

    return args.verify === undefined
        ? withUnchecked
        : {
              ...withUnchecked,
              verify: {
                  thread: args.verify.thread_key,
                  minutes: args.verify.minutes ?? 0,
              },
          };
};

/** The arguments as the model reads them. */
export const parameters = {
    type: "object",
    properties: {
        state: { type: "string", enum: [...ReportState.literals] },
        text: { type: "string" },
        evidence: {
            type: "array",
            description:
                "For ready: the tool calls that show the result, numbered from 1 in this order; cite them in the text as [1], [2]. The host checks that each call succeeded and that its result holds the quote, and lists them under the result as numbered references.",
            items: {
                type: "object",
                properties: {
                    call_id: {
                        type: "string",
                        description:
                            "The id of the tool call, as in the line `[call <id>]` at the top of its result.",
                    },
                    claim: {
                        type: "string",
                        description: "What the call showed.",
                    },
                    quote: {
                        type: "string",
                        description:
                            "The words of the result that show it, copied exactly as the tool gave them: one line or value, not the whole result.",
                    },
                },
                required: ["call_id", "claim", "quote"],
            },
        },
        unchecked: {
            type: "string",
            description:
                "For ready: what you did not check. Empty when you checked everything.",
        },
        verify: {
            type: "object",
            description:
                "For ready after a fix: the Thread whose next event confirms it, such as the monitor of the alert. The Ticket stays open until that event, or until a person answers after the wait.",
            properties: {
                thread_key: { type: "string" },
                minutes: {
                    type: "number",
                    description:
                        "How long to wait. The default is 120, at most 1440.",
                },
            },
            required: ["thread_key"],
        },
    },
    required: ["state", "text"],
};

const RECORDED = (state: ReportInput["state"]): ToolOutput => ({
    text: "Recorded.",
    isError: false,
    terminate: state !== "progress",
});

const STALE: ToolOutput = {
    text: "Not recorded: this run no longer owns the Ticket. Stop.",
    isError: true,
    terminate: true,
};

/** The report tool of a session. A Report is stored before the agent goes on (no Report only in memory). */
export const reportTool = (
    session: HostSession,
    calls: EngineCalls["Service"],
    journal: Journal["Service"],
    hostTools: ReadonlySet<string>
): AgentTool => {
    const recorded = (value: ReportInput) =>
        Effect.gen(function* () {
            const outcome = yield* calls.report(
                session.ticket.id,
                session.assignmentId,
                value
            );

            if (outcome !== "recorded" && outcome !== "stale")
                return errorOutput(
                    `Not recorded as ready: ${outcome.unsettled.map((call) => `${call.tool} (call ${call.callId})`).join(", ")} of this Ticket ${outcome.unsettled.length === 1 ? "has" : "have"} an unknown outcome that nobody settled yet. The work is not known to be done while a write may or may not have happened. Report blocked, and say which call a person must check.`
                );

            session.reported = session.reported || value.state !== "progress";

            return outcome === "recorded" ? RECORDED(value.state) : STALE;
        });

    return hostTool({
        name: REPORT_TOOL,
        description:
            "Report the state of the Ticket. The host posts ready, blocked and failed text to the conversation.",
        parameters,
        args: ReportArgs,
        call: (args) =>
            Effect.gen(function* () {
                const input = toReportInput(args);

                if (input.state !== "ready") return yield* recorded(input);

                const cited = input.evidence ?? [];
                const history = yield* Ref.get(session.agent.history);

                const known = yield* recordedCalls(
                    journal,
                    session.ticket.id,
                    cited
                );

                const problem = evidenceProblem(
                    history,
                    cited,
                    hostTools,
                    known,
                    yield* journal.used(session.ticket.id),
                    input.text
                );

                if (problem !== undefined) return errorOutput(problem);

                // The Report keeps the tool and the arguments of each call, so the result can name its sources.
                return yield* recorded(
                    cited.length === 0
                        ? input
                        : {
                              ...input,
                              evidence: described(
                                  history,
                                  cited,
                                  hostTools,
                                  known
                              ),
                          }
                );
            }),
        answer: (output) => output,
        usage: "haumea_report needs a valid state and text.",
    });
};
