// One tool call of a run: its intent is in the Journal before it runs and its outcome after, with one log line
// for each call.
import { Clock, Effect, type Context } from "effect";
import type { CallIntent, Journal, Replay } from "../agent/journal.ts";
import type { ToolCall } from "../agent/loop.ts";
import { errorOutput, type AgentTool } from "../agent/tool.ts";
import type { EngineCalls } from "./engine-calls.ts";
import { tierOf, type GuardServices } from "./guard.ts";
import {
    FOLLOW_TOOL,
    HANDBACK_TOOL,
    isHostTool,
    NOT_OWNER,
    SCHEDULE_CANCEL_TOOL,
    SCHEDULE_TOOL,
    UNRELATED_TOOL,
    WATCH_CANCEL_TOOL,
    WATCH_TOOL,
} from "./host-tool.ts";
import type { Session } from "./session.ts";

/**
 * The host tools that write a record of the Ticket and end at once. A tool that runs long (a script, a helper) or
 * that may wait for a person (an outreach, a Lesson) is not here: it fences its own write (`calls.owned`), or its
 * inner calls pass the guard one by one.
 */
const WRITES: ReadonlySet<string> = new Set([
    HANDBACK_TOOL,
    UNRELATED_TOOL,
    FOLLOW_TOOL,
    WATCH_TOOL,
    WATCH_CANCEL_TOOL,
    SCHEDULE_TOOL,
    SCHEDULE_CANCEL_TOOL,
]);

/** Run a call that the guard allowed. A host tool writes no intent. */
export const toolRunner = (deps: {
    readonly journal: Journal["Service"];
    readonly calls: EngineCalls["Service"];
    readonly services: Context.Context<GuardServices>;
}) => {
    const { journal, calls, services } = deps;

    // A call that is not `read` is an external effect: its intent is in the Journal before it runs.
    return (session: Session, call: ToolCall, tool: AgentTool) =>
        Effect.gen(function* () {
            const since = yield* Clock.currentTimeMillis;

            // One log line for each call that ran: which tool, under which tier and Approval, and how it ended.
            const ran = (
                output: {
                    readonly isError: boolean;
                    readonly text: string;
                },
                facts: Readonly<Record<string, string>>
            ) =>
                Effect.map(Clock.currentTimeMillis, (now) => ({
                    ...facts,
                    call: call.id,
                    tool: tool.name,
                    failed: output.isError,
                    chars: output.text.length,
                    ms: now - since,
                })).pipe(
                    Effect.flatMap((line) => Effect.logInfo("tool call", line))
                );

            if (isHostTool(tool.name)) {
                const run = tool.run(call.args, { id: call.id });

                // A host tool that writes the Ticket's own records does so in one transaction with the check
                // that this run still owns the Ticket: a stop that committed first leaves nothing to write.
                const output = WRITES.has(tool.name)
                    ? yield* calls.owned(
                          session.ticket.id,
                          session.assignmentId,
                          errorOutput(NOT_OWNER),
                          run
                      )
                    : yield* run;

                yield* ran(output, { tier: "host" });

                return output;
            }

            const tier = yield* tierOf(session.ticket, tool.name, call.args);

            const replay: Replay = tier === "read" ? "safe" : "unsafe";

            const approvalId = session.approved.get(call.id);

            session.approved.delete(call.id);

            const intent: CallIntent = {
                id: call.id,
                ticketId: session.ticket.id,
                tool: tool.name,
                args: call.args,
                replay,
                at: yield* Clock.currentTimeMillis,
            };

            yield* journal.begin(
                approvalId === undefined ? intent : { ...intent, approvalId }
            );

            const output = yield* tool.run(call.args, { id: call.id });

            // A write whose answer was lost may have happened: it stays on the Ticket as unknown. A read
            // changed nothing, so the agent can call it again. The Ticket records it before the call gets its
            // outcome: a crash between the two finds the intent again (invariant 5).
            if (output.unknownOutcome === true && replay === "unsafe")
                yield* calls.recordUncertain(session.ticket.id, [
                    { callId: call.id, tool: tool.name },
                ]);

            yield* journal.finish(call.id, output);

            yield* ran(
                output,
                approvalId === undefined
                    ? { tier }
                    : { tier, approval: approvalId }
            );

            return output;
        }).pipe(
            Effect.withSpan("agent.tool", {
                attributes: { tool: tool.name },
            }),
            Effect.annotateLogs({
                ticket: session.ticket.id,
                assignment: session.assignmentId,
            }),
            Effect.provide(services)
        );
};
