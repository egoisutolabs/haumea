// The test adapter of EngineCalls: it records each call of the agent to the Engine and answers it.
import { Context, Effect, Layer, Queue } from "effect";
import type { ReportOutcome } from "../../src/core/engine.ts";
import type { ReportInput } from "../../src/core/ports.ts";
import { EngineCalls } from "../../src/executor/engine-calls.ts";

export interface ReportEvent {
    readonly ticketId: string;
    readonly assignmentId: string;
    readonly report: ReportInput;
}

/** A Thread call of the agent, with its arguments in order. */
export interface RecordedCall {
    readonly method: "handback" | "unrelated" | "follow" | "recordUncertain";
    readonly args: ReadonlyArray<string>;
}

/** What the recorder saw: the Reports, and the other calls. */
export class RecordedCalls extends Context.Service<
    RecordedCalls,
    {
        readonly reports: Queue.Queue<ReportEvent>;
        readonly others: Queue.Queue<RecordedCall>;
    }
>()("test/RecordedCalls") {}

/** EngineCalls that record every call. A Report gets `outcome`; a Thread call gets `true`. */
export const recordingCalls = (
    outcome: (event: ReportEvent) => ReportOutcome = () => "recorded"
) =>
    Layer.effectContext(
        Effect.gen(function* () {
            const reports = yield* Queue.unbounded<ReportEvent>();
            const others = yield* Queue.unbounded<RecordedCall>();

            const thread =
                (method: RecordedCall["method"]) =>
                (...args: ReadonlyArray<string>) =>
                    Queue.offer(others, { method, args }).pipe(Effect.as(true));

            const calls: EngineCalls["Service"] = {
                report: (ticketId, assignmentId, report) => {
                    const event = { ticketId, assignmentId, report };

                    return Queue.offer(reports, event).pipe(
                        Effect.as(outcome(event))
                    );
                },
                handback: thread("handback"),
                unrelated: thread("unrelated"),
                follow: thread("follow"),
                watch: () => Effect.succeed({ id: "w1" }),
                cancelWatch: () => Effect.succeed(true),
                // This adapter has no Ticket uncertainty entries to close.
                checkUncertain: () => Effect.succeed(false),
                // The recording Engine has no Ticket to read: the work runs.
                owned: (_ticket, _assignment, _stale, work) => work,
                recordUncertain: (ticketId, uncertain) =>
                    Queue.offer(others, {
                        method: "recordUncertain",
                        args: [
                            ticketId,
                            ...uncertain.map((call) => call.callId),
                        ],
                    }).pipe(Effect.asVoid),
            };

            return Context.make(EngineCalls, calls).pipe(
                Context.add(RecordedCalls, { reports, others })
            );
        })
    );
