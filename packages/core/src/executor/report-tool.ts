// The report tool: the agent says the state of its Ticket. A `ready` rests on evidence the host checks first.
import { Effect, Ref } from "effect";
import { errorOutput, type AgentTool, type ToolOutput } from "../agent/tool.ts";
import type { ReportInput } from "../core/ports.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { Journal } from "../agent/journal.ts";
import { recordedCalls } from "./call-results.ts";
import { described, evidenceProblem } from "./evidence.ts";
import {
    HOST_TOOLS,
    hostTool,
    REPORT_TOOL,
    type HostSession,
} from "./host-tool.ts";
import { parameters, ReportArgs, toReportInput } from "./report-args.ts";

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
    journal: Journal["Service"]
): AgentTool => {
    const recorded = (value: ReportInput) =>
        Effect.gen(function* () {
            const outcome = yield* calls.report(
                session.ticket.id,
                session.assignmentId,
                value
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
                    HOST_TOOLS,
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
                                  HOST_TOOLS,
                                  known
                              ),
                          }
                );
            }),
        answer: (output) => output,
        usage: "haumea_report needs a valid state and text.",
    });
};
