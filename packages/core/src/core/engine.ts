// The Engine (dsh `Engine`): the only writer of Triggers, Threads, Decisions and Tickets, as a facade over its parts
// (`packages/core/src/core/engine/`): Intake, Evals, Tickets, Assignments and Replies. Each command is one Store transaction; what
// must happen after it (launches, deliveries, messages, notices) is a durable effect or a queued Thread in that
// transaction. Each caller gets the role it needs (`EngineFor*`), not the whole Engine.
import { Context, Duration, Effect, Layer } from "effect";
import { Approvals } from "./approvals.ts";
import { EffectQueue } from "./effects.ts";
import { assignmentsPart } from "./engine/assignments.ts";
import { evalsPart } from "./engine/evals.ts";
import { intakePart } from "./engine/intake.ts";
import { enginePart } from "./engine/part.ts";
import { peoplePart } from "./engine/people.ts";
import { repliesPart } from "./engine/replies.ts";
import { ticketsPart } from "./engine/tickets.ts";
import { TicketTimers } from "./engine/timers.ts";
import type { EngineService } from "./engine/service.ts";
import { handlers } from "./handlers.ts";
import {
    Assessor,
    Bindings,
    Channels,
    Executor,
    Outbox,
    PolicySource,
    Store,
} from "./ports.ts";
import { Timers } from "./timers.ts";

export type { Admission } from "./engine/intake.ts";

export type { Received } from "./engine/part.ts";

export { NOTICE, type ReportOutcome } from "./engine/reports.ts";

export { UNAVAILABLE_REPLY } from "./engine/eval/judgements.ts";

export { ACKNOWLEDGE_DELAY } from "./engine/replies.ts";

export { WATCH, WatchDue } from "./engine/timers.ts";

export type {
    EngineForExecutor,
    EngineForPeople,
    EngineForRuntime,
    EngineForSources,
} from "./engine/service.ts";

export type { EngineService } from "./engine/service.ts";

/** How long one assessment can take before its batch goes back to the queue. The config sets it. */
export const AssessmentTimeout = Context.Reference<Duration.Duration>(
    "haumea/AssessmentTimeout",
    { defaultValue: () => Duration.minutes(2) }
);

export class Engine extends Context.Service<Engine, EngineService>()(
    "haumea/Engine"
) {
    static readonly layer = Layer.effect(Engine, make());
}

function make() {
    return Effect.gen(function* () {
        const part = yield* enginePart({
            store: yield* Store,
            policies: yield* PolicySource,
            assessor: yield* Assessor,
            executor: yield* Executor,
            channels: yield* Channels,
            outbox: yield* Outbox,
            approvals: yield* Approvals,
            timers: yield* Timers,
            effects: yield* EffectQueue,
            assessmentTimeout: yield* AssessmentTimeout,
            bindings: yield* Bindings,
        });

        // The parts, in the order of what each one needs (dsh: Replies, Tickets, Assignments, Evals, Intake).
        const replies = repliesPart(part);
        const tickets = ticketsPart(part, replies);
        const assignments = assignmentsPart(part, tickets, replies);
        const evals = evalsPart(part, tickets, replies);
        const intake = intakePart(part, tickets, evals, replies);
        const people = peoplePart(part, tickets);

        part.wire(evals.drain);

        const engine: EngineService = {
            admit: intake.admit,
            receive: intake.receive,
            skip: intake.skip,
            bindThread: tickets.bindThread,
            threadClosed: tickets.threadClosed,
            threadReopened: tickets.threadReopened,
            drain: evals.drain,
            recover: assignments.restartAll.pipe(
                Effect.andThen(evals.resumeAll)
            ),
            restartTickets: assignments.restartAll,
            resumeEvals: evals.resumeAll,
            repair: assignments.repair,
            stop: tickets.stop,
            retry: people.retry,
            reevaluate: people.reevaluate,
            dismiss: people.dismiss,
            unsubscribe: people.unsubscribe,
            policyChanged: people.policyChanged,
            requestStatus: people.requestStatus,
            note: people.note,
            report: assignments.report,
            assignmentStarted: assignments.assignmentStarted,
            inputsDelivered: assignments.inputsDelivered,
            recordUncertain: assignments.recordUncertain,
            asAssignment: assignments.asAssignment,
            checkUncertain: assignments.checkUncertain,
            handback: tickets.handback,
            follow: tickets.follow,
            unrelated: tickets.unrelated,
            watch: tickets.watch,
            cancelWatch: tickets.cancelWatch,
            watchPolled: tickets.watchPolled,
            handlers: handlers({
                timers: {
                    [TicketTimers.acknowledge.kind]: (timer) =>
                        replies.acknowledgeDue(timer.payload),
                    [TicketTimers.verify.kind]: (timer) =>
                        tickets.verifyDue(timer.payload),
                },
            }),
        };

        return engine;
    });
}

/** The handlers of the Engine's timers: a held acknowledgement, and the waits that ran out. */
export const engineHandlers = Effect.map(Engine, (engine) => engine.handlers);
