// One run of a session: the agent loop on the session's Inputs, in a worker slot. It ends with a Report, the
// agent's or the host's.
import { Effect, Result } from "effect";
import { run, type AgentSpec, type LoopHooks } from "../agent/loop.ts";
import type { ReportInput } from "../core/ports.ts";
import { withModel, type Llm } from "../llm.ts";
import type { EngineCalls } from "./engine-calls.ts";
import { failureText, goingOn } from "./run-failures.ts";
import type { ExecutorSettings } from "./runtime.ts";
import type { Session } from "./session.ts";
import type { WorkerSlots } from "./slots.ts";

/** What one run reads. `specFor` and `hooksFor` make the spec and the loop hooks of a session. */
export interface RunParts {
    readonly calls: EngineCalls["Service"];
    readonly llm: Llm["Service"];
    readonly slots: WorkerSlots;
    readonly config: ExecutorSettings["Service"];
    readonly specFor: (session: Session) => Effect.Effect<AgentSpec>;
    readonly hooksFor: (session: Session) => LoopHooks;
}

/** Run the session one time on `text`, which carries the Inputs of `inputIds`. */
export const runOf = (deps: RunParts) => {
    const { calls, llm, slots, specFor, hooksFor } = deps;

    // A Report the run makes itself, such as `waiting` at its end. It is stored before the run goes on.
    const report = (session: Session, value: ReportInput) =>
        calls.report(session.ticket.id, session.assignmentId, value);

    // One run holds one worker slot. A run without a Report reports `waiting` with the agent's last words.
    // The run is marked active in the Journal while it runs. A crash leaves the mark, and a restart resumes.
    return (session: Session, text: string, inputIds: ReadonlyArray<string>) =>
        Effect.gen(function* () {
            session.reported = false;

            const spec = yield* specFor(session);

            const attempt = (input: string, ids: ReadonlyArray<string>) =>
                run(spec, hooksFor(session), session.agent, input, ids).pipe(
                    withModel(llm.worker),
                    Effect.annotateLogs({
                        ticket: session.ticket.id,
                        assignment: session.assignmentId,
                    }),
                    (work) => slots.during(session, work),
                    Effect.result
                );

            // A failure that can pass goes on by itself some times (`run-failures.ts`).
            const result = yield* goingOn(
                session.ticket.id,
                yield* attempt(text, inputIds),
                (note) => attempt(note, [])
            );

            if (Result.isFailure(result)) {
                yield* Effect.logError("run failed", {
                    ticket: session.ticket.id,
                    error: result.failure.message.slice(0, 2000),
                });

                return yield* report(session, {
                    state: "failed",
                    text: failureText(result.failure),
                }).pipe(Effect.asVoid);
            }

            if (session.reported) return;

            const ended = result.success;

            yield* report(
                session,
                ended.stop === "turn_limit"
                    ? {
                          state: "blocked",
                          text: `I reached the limit of ${deps.config.maxTurns} turns. ${ended.text}`,
                      }
                    : { state: "waiting", text: ended.text }
            );
        });
};
