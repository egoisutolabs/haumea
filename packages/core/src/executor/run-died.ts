// A defect in a run of a session (invariant 10: an explicit, durable decision, as a crash of the process is). A tool
// whose run dies gives its call a result (`diedOutput`): a write may have taken effect and is recorded as unknown, a
// read changed nothing and is a failed call. A defect anywhere else ends the run's fiber (`runsDied`): the cause is
// logged, the calls it cut are accounted for, the session is released so that a later Input starts a run, and a
// person reads a `failed` Report.
import { Cause, Effect } from "effect";
import type { Journal, Replay } from "../agent/journal.ts";
import { errorOutput, type ToolOutput } from "../agent/tool.ts";
import type { ReportInput } from "../core/ports.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { RecoveryLock } from "./recovery-lock.ts";
import type { Uncertain } from "./runtime.ts";
import type { Session, Sessions } from "./session.ts";

/** The result of a write that was running when something inside haumea failed: it may have happened. */
export const WRITE_DIED =
    "interrupted: something inside haumea failed while this call ran. It may or may not have taken effect. Check its effect before you call it again.";

/** The result of a read that was running when something inside haumea failed: a read changes nothing. */
export const READ_DIED =
    "failed: something inside haumea failed while this read ran. It changed nothing; call it again if you still need it.";

/** What a person reads when a run ended with a defect. The cause stays in the log. */
export const RUN_DIED_REPORT =
    "Something inside haumea failed while I worked on this, and the work stopped. Any change I may have made is listed for you to check. Write here to try again.";

/** How much of a cause one log line carries. */
const CAUSE_CHARS = 4000;

/** The text of a cause for the log. */
const causeText = (cause: Cause.Cause<unknown>): string =>
    Cause.pretty(cause).slice(0, CAUSE_CHARS);

/** The result of a call whose tool died: an unknown outcome for a write, a failed call for a read. */
export const diedOutput = (replay: Replay): ToolOutput =>
    replay === "unsafe"
        ? { ...errorOutput(WRITE_DIED), unknownOutcome: true }
        : errorOutput(READ_DIED);

/** The log line of a tool whose run died, with the cause. The call gets `diedOutput`. */
export const logToolDied = (
    call: { readonly id: string; readonly tool: string },
    cause: Cause.Cause<unknown>
) =>
    Effect.logError("tool call died", {
        call: call.id,
        tool: call.tool,
        cause: causeText(cause),
    });

/** What the end of a session's runs reads. */
export interface RunDiedDeps {
    readonly sessions: Pick<Sessions, "release">;
    readonly journal: Journal["Service"];
    readonly calls: Pick<EngineCalls["Service"], "report" | "recordUncertain">;
    readonly lock: RecoveryLock;
}

/**
 * Account for the calls that a dead run left with an intent and no outcome: each write is recorded on the Ticket as
 * uncertain (a person hears of it) before it gets its result, so a crash between the two finds it again; each
 * read gets a failed result. Under the Ticket's recovery lock, as a stop's accounting is.
 */
const accountForCutCalls = (deps: RunDiedDeps, ticketId: string) =>
    deps.lock.holding(
        ticketId,
        Effect.gen(function* () {
            const cut = yield* deps.journal.unfinished(ticketId);

            const writes: ReadonlyArray<Uncertain> = cut.flatMap((intent) =>
                intent.replay === "unsafe"
                    ? [{ callId: intent.id, tool: intent.tool }]
                    : []
            );

            if (writes.length > 0)
                yield* deps.calls.recordUncertain(ticketId, writes);

            yield* Effect.forEach(
                cut,
                (intent) =>
                    deps.journal.finish(
                        intent.id,
                        diedOutput(intent.replay),
                        ticketId
                    ),
                { discard: true }
            );
        })
    );

/** One step of the end of a dead run: a failure of it is logged, and the next step still runs. */
const step = (what: string, session: Session, work: Effect.Effect<unknown>) =>
    work.pipe(
        Effect.asVoid,
        Effect.catchCause((cause) =>
            Effect.logError(`after a run died: ${what} failed`, {
                ticket: session.ticket.id,
                assignment: session.assignmentId,
                cause: causeText(cause),
            })
        )
    );

/**
 * The runs of a session ended with a defect. Its cause is logged with the Ticket and the Assignment; the session
 * is released first, so that a later Input binds a new one (whose repair reads the transcript) and the self-repair
 * pass sees no session that runs the Assignment; then the cut calls are accounted for, and the Assignment gets a
 * `failed` Report. The call that died is not run again: a write that died may have happened (invariant 5).
 */
export const runsDied = (
    deps: RunDiedDeps,
    session: Session,
    cause: Cause.Cause<unknown>
) =>
    Effect.gen(function* () {
        const ticketId = session.ticket.id;

        yield* Effect.logError("run died", {
            ticket: ticketId,
            assignment: session.assignmentId,
            cause: causeText(cause),
        });

        yield* deps.sessions.release(session);
        yield* step(
            "the account of its cut calls",
            session,
            accountForCutCalls(deps, ticketId)
        );

        const report: ReportInput = { state: "failed", text: RUN_DIED_REPORT };

        yield* step(
            "its Report",
            session,
            deps.calls.report(ticketId, session.assignmentId, report)
        );
    });
