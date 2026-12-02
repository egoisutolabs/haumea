// The runs of a session. Inputs come in through the Journal's inbox (`deliverInputs`); the session runs until the
// inbox is empty (`runUntilInboxEmpty`). One run (`runOnce`) is the agent loop on the Inputs it took, in a worker
// slot; it ends with a Report, the agent's or the host's.
import { Cause, Effect, Exit, FiberMap, Queue, Result } from "effect";
import { run, type AgentSpec, type LoopHooks } from "../agent/loop.ts";
import type { ReportInput, Input } from "../core/ports.ts";
import { withModel, type Llm } from "../llm.ts";
import type { Journal } from "../agent/journal.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { RecoveryLock } from "./recovery-lock.ts";
import { runsDied } from "./run-died.ts";
import { failureText, goingOn } from "./run-failures.ts";
import type { ExecutorSettings } from "./runtime.ts";
import type { Session, Sessions } from "./session.ts";
import type { WorkerSlots } from "./slots.ts";
import { inputText } from "./prompt.ts";

/** What the runs of a session read. */
export interface RunDeps {
    readonly sessions: Sessions;
    readonly journal: Journal["Service"];
    /** The fibers of the sessions' runs, by Ticket. */
    readonly runs: FiberMap.FiberMap<string>;
    readonly calls: Pick<EngineCalls["Service"], "report" | "recordUncertain">;
    /** The lock the account of a dead run's cut calls holds, as a stop's does (`run-died.ts`). */
    readonly lock: RecoveryLock;
    readonly llm: Pick<Llm["Service"], "worker">;
    readonly slots: WorkerSlots;
    readonly config: Pick<ExecutorSettings["Service"], "maxTurns">;
    /** The spec of the session's next run. */
    readonly specFor: (session: Session) => Effect.Effect<AgentSpec>;
    readonly hooksFor: (session: Session) => LoopHooks;
}

/**
 * Give Inputs to a session. A running agent takes them at its next turn boundary, an idle one starts a run.
 * `onceQueued` runs once they are in the Journal's inbox, before the agent can take them.
 */
export const deliverInputs = (
    deps: RunDeps,
    session: Session,
    inputs: ReadonlyArray<Input>,
    onceQueued: Effect.Effect<void>
) =>
    Effect.gen(function* () {
        const { journal } = deps;

        // An Input that is in the inbox already is a repeated delivery: it steers nothing a second time.
        const queued = yield* Effect.filter(inputs, (input) =>
            journal.enqueue(session.ticket.id, input)
        );

        yield* onceQueued;

        if (session.running)
            for (const input of queued)
                yield* Queue.offer(session.agent.steering, {
                    text: inputText(input),
                    inputIds: [input.id],
                });

        yield* startRuns(deps, session);
    });

/**
 * Start the session's runs in their own fiber, unless they go on already. However the fiber ends, the session no
 * longer runs; a fiber that ends with a defect is the decision of `runsDied`, never a silent end that leaves the
 * Ticket running with nobody to run it. An interruption is a stop or a shutdown, whose owner accounts for it.
 */
const startRuns = (deps: RunDeps, session: Session) =>
    Effect.gen(function* () {
        if (session.running) return;

        session.running = true;
        yield* FiberMap.run(
            deps.runs,
            session.ticket.id,
            runUntilInboxEmpty(deps, session).pipe(
                Effect.onExit((exit) =>
                    Effect.gen(function* () {
                        session.running = false;

                        if (
                            Exit.isFailure(exit) &&
                            !Cause.hasInterruptsOnly(exit.cause)
                        )
                            yield* runsDied(deps, session, exit.cause);
                    })
                )
            )
        );
    });

/**
 * Take the inbox into runs until it is empty. An Input stays unread in the Journal until a message that carries
 * it is in the transcript; messages steered into a run are in the inbox too.
 * `session.running` changes only at points without a yield, so `startRuns` and this loop agree on it.
 */
const runUntilInboxEmpty = (deps: RunDeps, session: Session) =>
    Effect.gen(function* () {
        const { journal } = deps;
        const ticketId = session.ticket.id;

        while (deps.sessions.get(ticketId) === session) {
            // Each steered message is in the inbox too, and the inbox is read next: without this, the next run
            // would get the message a second time at its first turn boundary.
            yield* Queue.clear(session.agent.steering);

            const inputs = yield* journal.inbox(ticketId);

            if (inputs.length === 0) {
                session.running = false;

                // An Input that came while the flag changed starts one more run here.
                if ((yield* journal.inbox(ticketId)).length === 0) return;

                session.running = true;
                continue;
            }

            yield* runOnce(
                deps,
                session,
                inputs.map(inputText).join("\n\n"),
                inputs.map((input) => input.id)
            );
        }
    });

/**
 * Run the session one time on `text`, which carries the Inputs of `inputIds`. A run without a Report reports
 * `waiting` with the agent's last words; a failed run reports `failed`. The run is marked active in the Journal
 * while it runs: a crash leaves the mark, and a restart resumes.
 */
export const runOnce = (
    deps: RunDeps,
    session: Session,
    text: string,
    inputIds: ReadonlyArray<string>
) =>
    Effect.gen(function* () {
        session.reported = false;

        const spec = yield* deps.specFor(session);

        const attempt = (input: string, ids: ReadonlyArray<string>) => {
            const loop = run(
                spec,
                deps.hooksFor(session),
                session.agent,
                input,
                ids
            ).pipe(
                withModel(deps.llm.worker),
                Effect.annotateLogs({
                    ticket: session.ticket.id,
                    assignment: session.assignmentId,
                })
            );

            // One run holds one worker slot.
            return Effect.result(deps.slots.during(session, loop));
        };

        // A failure that can pass goes on by itself some times (`run-failures.ts`).
        const result = yield* goingOn(
            session.ticket.id,
            yield* attempt(text, inputIds),
            (note) => attempt(note, [])
        );

        // A Report the host makes for the run. It is stored before the session goes on.
        const report = (value: ReportInput) =>
            deps.calls.report(session.ticket.id, session.assignmentId, value);

        if (Result.isFailure(result)) {
            yield* Effect.logError("run failed", {
                ticket: session.ticket.id,
                error: result.failure.message.slice(0, 2000),
            });
            yield* report({
                state: "failed",
                text: failureText(result.failure),
            });

            return;
        }

        if (session.reported) return;

        const ended = result.success;

        yield* report(
            ended.stop === "turn_limit"
                ? {
                      state: "blocked",
                      text: `I reached the limit of ${deps.config.maxTurns} turns. ${ended.text}`,
                  }
                : { state: "waiting", text: ended.text }
        );
    });
