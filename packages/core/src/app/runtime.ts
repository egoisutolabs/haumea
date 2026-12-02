// The runtime: the background work of haumea, the same in production, in the terminal harness and in tests. Each module
// publishes the handlers of the timer and effect kinds it owns; the runtime combines them, rejects duplicate kinds, and
// starts every loop.
import { Cause, Effect, Deferred, Duration, Schedule, Stream } from "effect";
import { approvalHandlers } from "../core/approvals.ts";
import { combine } from "../core/handlers.ts";
import { outboxHandlers, Receipts } from "../core/outbox.ts";
import { pollHandlers } from "../executor/polls.ts";
import { executionHandlers } from "../executor/queued.ts";
import {
    engineHandlers,
    Engine,
    type EngineForRuntime,
} from "../core/engine.ts";
import { EFFECT_RETRIES, effectHealth } from "../core/effect/health.ts";
import { OUTBOUND, outboundHealth } from "../core/outbox/health.ts";
import { EffectQueue, runEffects } from "../core/effects.ts";
import { HealthBoard, supervised } from "../core/health.ts";
import { policyVersion } from "../core/policy/config.ts";
import { PolicySource } from "../core/ports.ts";
import { runTimers, type FailingTimer } from "../core/timers.ts";
import { watchPass } from "../core/watch.ts";
import { Admitted } from "../sources/inbox.ts";
import { noticeHandlers } from "./assessment.ts";
import { chatScheduleHandlers } from "./chat-schedules.ts";
import { scheduleHandlers, armSchedules } from "./schedules.ts";
import { RETENTION_INTERVAL, retentionPass } from "./retention.ts";

/** Every timer and effect handler of haumea. A kind that two modules claim stops the start. */
export const allHandlers = Effect.all([
    engineHandlers,
    approvalHandlers,
    outboxHandlers,
    noticeHandlers,
    executionHandlers,
    pollHandlers,
    scheduleHandlers,
    chatScheduleHandlers,
]).pipe(Effect.flatMap(combine));

/** How often the self-repair pass and the stall watch run. */
export const PASS_INTERVAL = Duration.minutes(1);

/** The board name of the restart rule and the minute passes. */
const PASSES = "passes";

/** The board name of the timers whose handler fails. */
const TIMER_HANDLERS = "timer handlers";

/** How many Evals run at once. */
const EVAL_CONCURRENCY = 8;

/**
 * Start the background work, each part in a fiber of the current scope and under the health board (`supervised`): a
 * part that dies says so on the board and in the log, and starts again.
 * - the restart rule decides each interrupted Assignment, then every minute the self-repair pass and the stall watch;
 * - the due timers fire, and the durable effects run, the effects only after the restart rule: an effect stored
 *   before the stop must not wake an Assignment that the rule is about to replace;
 * - a timer or an effect kind that keeps failing says so on the board;
 * - once a day the retention pass clears the Journals of Tickets that ended long ago, when the config asks for it;
 * - the admitted Triggers get their Evals, one batch at a time per Thread.
 */
export const runtime = Effect.gen(function* () {
    const engine: EngineForRuntime = yield* Engine;
    const admitted = yield* Admitted;
    const handlers = yield* allHandlers;
    const restarted = yield* Deferred.make<void>();
    const minutePass = yield* newMinutePass(engine);

    const restartThenPasses = Effect.gen(function* () {
        yield* engine.restartTickets;
        yield* Deferred.succeed(restarted, undefined);
        yield* engine.resumeEvals;
        yield* Effect.repeat(minutePass, Schedule.spaced(PASS_INTERVAL));
    });

    const effectsAfterRestart = Effect.gen(function* () {
        yield* Deferred.await(restarted);
        yield* runEffects(handlers.effects);
    });

    const evals = Stream.fromQueue(admitted).pipe(
        Stream.mapEffect((trigger) => engine.drain(trigger.threads[0]), {
            concurrency: EVAL_CONCURRENCY,
        }),
        Stream.runDrain
    );

    yield* Effect.forkScoped(supervised(PASSES, restartThenPasses));

    // Each schedule has its timer before the timers run.
    yield* armSchedules;
    yield* Effect.forkScoped(
        supervised("timers", runTimers(handlers.timers, reportFailingTimers))
    );
    yield* Effect.forkScoped(supervised("effects", effectsAfterRestart));

    // With no `state.keepDays` a pass does nothing.
    yield* Effect.forkScoped(
        supervised(
            "retention",
            Effect.repeat(retentionPass, Schedule.spaced(RETENTION_INTERVAL))
        )
    );
    yield* Effect.forkScoped(supervised("evals", evals));
});

/**
 * The work of each minute: the self-repair pass, the note of a changed Policy, the stall watch, and the health of
 * the effect queue. One pass that fails does not end the loop: the board shows it until a pass works again.
 */
const newMinutePass = (engine: EngineForRuntime) =>
    Effect.gen(function* () {
        const board = yield* HealthBoard;
        const queue = yield* EffectQueue;
        const receipts = yield* Receipts;
        const policies = yield* PolicySource;

        // The Policy version the open Tickets were last told of.
        let seen = policyVersion(yield* policies.current);

        // A Policy that was saved from the command line reaches the state, not this process: the pass sees the
        // new version, and the open Tickets get their note, as after a save in the dashboard.
        const notePolicyChange = Effect.gen(function* () {
            const now = policyVersion(yield* policies.current);

            if (now === seen) return;

            yield* engine.policyChanged(seen, now);
            seen = now;
        });

        const reportEffectHealth = Effect.gen(function* () {
            const health = effectHealth(yield* queue.listed);
            const outbound = outboundHealth(yield* receipts.stuck);

            yield* board.report(EFFECT_RETRIES, health.state, health.detail);
            // A message that did not go out is named apart: it is the answer a person waits for.
            yield* board.report(OUTBOUND, outbound.state, outbound.detail);
        });

        const reportFailedPass = <E>(cause: Cause.Cause<E>) =>
            Effect.gen(function* () {
                yield* Effect.logWarning("repair pass failed", cause);
                yield* board.report(
                    PASSES,
                    "error",
                    `a pass failed: ${String(cause).slice(0, 500)}`
                );
            });

        return Effect.gen(function* () {
            yield* engine.repair;
            yield* notePolicyChange;
            yield* watchPass;
            yield* reportEffectHealth;
            yield* board.report(PASSES, "ok", "running");
        }).pipe(Effect.catchCause(reportFailedPass));
    });

/** Say on the board which timers keep failing. A failing timer stays stored. */
const reportFailingTimers = (failing: ReadonlyArray<FailingTimer>) =>
    Effect.gen(function* () {
        const board = yield* HealthBoard;
        const first = failing[0];

        if (first === undefined)
            return yield* board.report(TIMER_HANDLERS, "ok", "no timer fails");

        yield* board.report(
            TIMER_HANDLERS,
            "degraded",
            `${failing.length} failing and kept; ${first.kind} failed ${first.failures} times: ${first.error.slice(0, 300)}`
        );
    });
