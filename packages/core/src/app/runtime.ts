// The runtime: the background work of haumea, the same in production, in the terminal harness and in tests. Each module
// publishes the handlers of the timer and effect kinds it owns; the runtime combines them and starts every loop.
import { Deferred, Duration, Effect, Schedule, Stream } from "effect";
import { approvalHandlers } from "../core/approvals.ts";
import { EFFECT_RETRIES, effectHealth } from "../core/effect-health.ts";
import { EffectQueue, runEffects } from "../core/effects.ts";
import {
    Engine,
    engineHandlers,
    type EngineForRuntime,
} from "../core/engine.ts";
import { combine } from "../core/handlers.ts";
import { HealthBoard, supervised } from "../core/health.ts";
import { policyVersion } from "../core/policy/config.ts";
import { PolicySource } from "../core/ports.ts";
import { outboxHandlers } from "../core/outbox.ts";
import { runTimers, type FailingTimer } from "../core/timers.ts";
import { watchPass } from "../core/watch.ts";
import { pollHandlers } from "../executor/polls.ts";
import { executionHandlers } from "../executor/queued.ts";
import { Admitted } from "../sources/inbox.ts";
import { noticeHandlers } from "./assessment.ts";
import { armSchedules, scheduleHandlers } from "./schedules.ts";
import { chatScheduleHandlers } from "./chat-schedules.ts";
import { RETENTION_INTERVAL, retentionPass } from "./retention.ts";

/** How often the self-repair pass and the stall watch run. */
export const PASS_INTERVAL = Duration.minutes(1);

/** The board name of the restart rule and the minute passes. */
const PASSES = "passes";

/** The board name of the timers whose handler fails. */
const TIMER_HANDLERS = "timer handlers";

/** How many Evals run at once. */
const EVAL_CONCURRENCY = 8;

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
    const all = yield* allHandlers;

    const board = yield* HealthBoard;

    const queue = yield* EffectQueue;
    const recovered = yield* Deferred.make<void>();

    const effectsHealth = Effect.flatMap(queue.listed, (listed) => {
        const health = effectHealth(listed);

        return board.report(EFFECT_RETRIES, health.state, health.detail);
    });

    const timersHealth = (failing: ReadonlyArray<FailingTimer>) =>
        failing.length === 0
            ? board.report(TIMER_HANDLERS, "ok", "no timer fails")
            : board.report(
                  TIMER_HANDLERS,
                  "degraded",
                  `${failing.length} failing and kept; ${failing[0]?.kind} failed ${failing[0]?.failures} times: ${failing[0]?.error.slice(0, 300)}`
              );

    // A Policy that was saved from the command line reaches the state, not this process: the pass sees the new
    // version, and the open Tickets get their note, as after a save in the dashboard.
    const policies = yield* PolicySource;
    let seen = policyVersion(yield* policies.current);

    const policyWatch = Effect.gen(function* () {
        const now = policyVersion(yield* policies.current);

        if (now === seen) return;

        yield* engine.policyChanged(seen, now);
        seen = now;
    });

    // One pass that fails does not end the loop: the board shows it until a pass works again.
    const pass = engine.repair.pipe(
        Effect.andThen(policyWatch),
        Effect.andThen(watchPass),
        Effect.andThen(effectsHealth),
        Effect.andThen(board.report(PASSES, "ok", "running")),
        Effect.catchCause((cause) =>
            Effect.logWarning("repair pass failed", cause).pipe(
                Effect.andThen(
                    board.report(
                        PASSES,
                        "error",
                        `a pass failed: ${String(cause).slice(0, 500)}`
                    )
                )
            )
        )
    );

    yield* supervised(
        PASSES,
        engine.restartTickets.pipe(
            Effect.andThen(Deferred.succeed(recovered, undefined)),
            Effect.andThen(engine.resumeEvals),
            Effect.andThen(
                pass.pipe(Effect.repeat(Schedule.spaced(PASS_INTERVAL)))
            )
        )
    ).pipe(Effect.forkScoped);
    // Each schedule has its timer before the timers run.
    yield* armSchedules;
    yield* supervised("timers", runTimers(all.timers, timersHealth)).pipe(
        Effect.forkScoped
    );
    yield* supervised(
        "effects",
        Deferred.await(recovered).pipe(Effect.andThen(runEffects(all.effects)))
    ).pipe(Effect.forkScoped);
    // With no `state.keepDays` a pass does nothing.
    yield* supervised(
        "retention",
        retentionPass.pipe(Effect.repeat(Schedule.spaced(RETENTION_INTERVAL)))
    ).pipe(Effect.forkScoped);
    yield* supervised(
        "evals",
        Stream.fromQueue(admitted).pipe(
            Stream.mapEffect((trigger) => engine.drain(trigger.threads[0]), {
                concurrency: EVAL_CONCURRENCY,
            }),
            Stream.runDrain
        )
    ).pipe(Effect.forkScoped);
});
