// One tool call of a run, after the guard allowed it: a guarded call has its intent in the Journal before it runs
// and its outcome after; a host tool writes no intent. Each call that ran gets one log line.
import { Cause, Clock, Effect } from "effect";
import type { CallIntent, Journal, Replay } from "../../agent/journal.ts";
import { type LiveTexts, toolProgress } from "../../agent/live-text.ts";
import type { ToolCall } from "../../agent/loop.ts";
import {
    errorOutput,
    type AgentTool,
    type ToolOutput,
} from "../../agent/tool.ts";
import type { EngineCalls } from "../engine-calls.ts";
import type { Guard } from "../guard.ts";
import { NOT_OWNER } from "../host/tool.ts";
import type { HostExecution, HostToolRules } from "../host/tool-catalog.ts";
import { diedOutput, logToolDied } from "../run-died.ts";
import type { Session } from "../session.ts";
import { ticketFacts } from "./gates.ts";

/** What running one call reads and writes. */
export interface ToolRunDeps {
    readonly journal: Journal["Service"];
    readonly calls: Pick<EngineCalls["Service"], "owned" | "recordUncertain">;
    readonly guard: Pick<Guard, "tierOf">;
    readonly hostTools: HostToolRules;
    /** Where a tool shows its progress to a person who watches. Absent: nobody can watch. */
    readonly live?: LiveTexts | undefined;
}

/** The session of the call: its Ticket, its Assignment and the Approvals of its calls. */
type CallSession = Pick<Session, "ticket" | "assignmentId" | "approved">;

/** What ran, for the log line: under which tier, and under which Approval when one allowed it. */
interface Ran {
    readonly output: ToolOutput;
    readonly logged: Readonly<Record<string, string>>;
}

/** Run a call that the guard allowed, and log it. */
export const runToolCall = (
    deps: ToolRunDeps,
    session: CallSession,
    call: ToolCall,
    tool: AgentTool
) =>
    Effect.gen(function* () {
        const since = yield* Clock.currentTimeMillis;
        const execution = deps.hostTools.execution(tool.name);

        const { output, logged } =
            execution === undefined
                ? yield* runGuardedTool(deps, session, call, tool)
                : yield* runHostTool(deps, session, call, tool, execution);

        yield* Effect.logInfo("tool call", {
            ...logged,
            call: call.id,
            tool: tool.name,
            failed: output.isError,
            chars: output.text.length,
            ms: (yield* Clock.currentTimeMillis) - since,
        });

        return output;
    }).pipe(
        Effect.withSpan("agent.tool", { attributes: { tool: tool.name } }),
        Effect.annotateLogs({
            ticket: session.ticket.id,
            assignment: session.assignmentId,
        })
    );

/**
 * A host tool that writes the Ticket's own records does so in one transaction with the check that this run still
 * owns the Ticket: a stop that committed first leaves nothing to write.
 */
const runHostTool = (
    deps: ToolRunDeps,
    session: CallSession,
    call: ToolCall,
    tool: AgentTool,
    execution: HostExecution
) =>
    Effect.gen(function* () {
        const run = tool.run(call.args, { id: call.id });

        const output =
            execution === "transaction"
                ? yield* deps.calls.owned(
                      session.ticket.id,
                      session.assignmentId,
                      errorOutput(NOT_OWNER),
                      run
                  )
                : yield* run;

        const ran: Ran = { output, logged: { tier: "host" } };

        return ran;
    });

/** A guarded call is an external effect: its intent is in the Journal before it runs (invariant 5). */
const runGuardedTool = (
    deps: ToolRunDeps,
    session: CallSession,
    call: ToolCall,
    tool: AgentTool
) =>
    Effect.gen(function* () {
        const { journal } = deps;

        const tier = yield* deps.guard.tierOf(
            session.ticket,
            tool.name,
            call.args
        );

        // What recovery may do with this call if a crash cuts it: a read can run again, a write cannot.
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

        // A tool may show a line of progress while it runs. Only a Ticket that a person can watch has a place
        // for it; the line is dropped when the call ends.
        const progress =
            deps.live?.on === true
                ? toolProgress(
                      { texts: deps.live, key: session.ticket.id },
                      tool.name
                  )
                : undefined;

        const ticket = ticketFacts(session.ticket);

        // `suspend`: a tool that throws before it gives its effect dies here too, not in the run.
        const output = yield* Effect.suspend(() =>
            tool.run(
                call.args,
                progress === undefined
                    ? { id: call.id, ticket }
                    : { id: call.id, ticket, progress: progress.show }
            )
        ).pipe(
            // A tool whose run dies ends this call, not the run: a write that died may have happened.
            Effect.catchDefect((defect) =>
                Effect.as(
                    logToolDied(
                        { id: call.id, tool: tool.name },
                        Cause.die(defect)
                    ),
                    diedOutput(replay)
                )
            ),
            Effect.ensuring(Effect.sync(() => progress?.close()))
        );

        // A write whose answer was lost may have happened: it stays on the Ticket as unknown. A read changed
        // nothing, so the agent can call it again. The Ticket records it before the call gets its outcome: a
        // crash between the two finds the intent again.
        if (output.unknownOutcome === true && replay === "unsafe")
            yield* deps.calls.recordUncertain(session.ticket.id, [
                { callId: call.id, tool: tool.name },
            ]);

        // The call ended here, as this process saw it: the time between the intent and this is its duration.
        yield* journal.finish(
            call.id,
            { ...output, endedAt: yield* Clock.currentTimeMillis },
            session.ticket.id
        );

        const ran: Ran = {
            output,
            logged:
                approvalId === undefined
                    ? { tier }
                    : { tier, approval: approvalId },
        };

        return ran;
    });
