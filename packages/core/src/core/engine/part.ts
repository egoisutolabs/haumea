// What every part of the Engine shares (dsh's `EnginePart`): the ports, the clock, one transaction per command with the
// work that follows its commit, the interpreter of lifecycle steps (`apply` saves a step's Ticket and does the work the
// step owes through the ports, in the caller's transaction), and the small writes of Threads and Decisions.
import { Effect, Clock, type Duration, FiberSet } from "effect";
import { Step, Work } from "../lifecycle/step.ts";
import { EARLIER_KEPT, type Decision } from "../models/decision.ts";
import { refusalSentence } from "../policy/reasons.ts";
import type { Thread } from "../models/thread.ts";
import type { Trigger } from "../models/trigger.ts";
import { policyVersion, type PolicyConfig } from "../policy/config.ts";
import type {
    Store,
    Assessor,
    Bindings,
    Channels,
    Executor,
    Outbox,
    PolicySource,
} from "../ports.ts";
import { enqueued } from "../batch.ts";
import * as Membership from "../membership.ts";
import type { Approvals } from "../approvals.ts";
import type { EffectQueue } from "../effects.ts";
import type { TicketInput } from "../models/ticket.ts";
import type { Timers } from "../timers.ts";
import { cancelTimer, setTimer, TicketTimers } from "./timers.ts";

/**
 * Save the Ticket of a lifecycle step and do the follow-up work it owes, in the caller's transaction: the
 * only place a step's effects happen. Answers the saved Ticket, or `undefined` when the step was refused.
 */
export const stepInterpreter =
    ({
        store,
        timers,
        executor,
    }: Pick<EngineDeps, "store" | "timers" | "executor">) =>
    (step: Step) =>
        Effect.gen(function* () {
            if (!Step.$is("Next")(step)) return undefined;

            const ticket = step.ticket;
            const id = ticket.id;

            yield* store.saveTicket(ticket);
            yield* Effect.forEach(
                step.work,
                Work.$match({
                    Start: ({ assignment }) =>
                        executor.start(ticket, assignment),
                    Deliver: ({ assignment }) =>
                        executor.deliver(ticket, assignment),
                    Stop: ({ assignment, reason }) =>
                        executor.stop(ticket, assignment, reason),
                    ScheduleWait: ({ due, since }) =>
                        setTimer(
                            timers,
                            TicketTimers.verify,
                            [id],
                            { ticketId: id, since },
                            due
                        ),
                    CancelWait: () =>
                        cancelTimer(timers, TicketTimers.verify, [id]),
                    ArmWatch: ({ watchId, due }) =>
                        setTimer(
                            timers,
                            TicketTimers.watch,
                            [id, watchId],
                            { ticketId: id, watchId },
                            due
                        ),
                    DropWatch: ({ watchId }) =>
                        cancelTimer(timers, TicketTimers.watch, [id, watchId]),
                }),
                { discard: true }
            );

            return ticket;
        });

/** A Decision as a later one keeps it. */
const past = (decision: Decision) => {
    const kept = {
        kind: decision.kind,
        reason: decision.reason,
        policyVersion: decision.policyVersion,
        at: decision.at,
    };

    const ticketed =
        decision.ticketId === undefined
            ? kept
            : { ...kept, ticketId: decision.ticketId };

    return decision.assessed === undefined
        ? ticketed
        : { ...ticketed, assessed: decision.assessed };
};

export const decisionWriter =
    (store: Store["Service"], now: Effect.Effect<string>) =>
    (
        trigger: Trigger,
        thread: Thread,
        policy: PolicyConfig,
        fields: Pick<Decision, "kind" | "reason"> &
            Partial<
                Pick<
                    Decision,
                    | "ticketId"
                    | "wouldAccept"
                    | "triggerIds"
                    | "assessed"
                    | "detail"
                >
            >
    ) =>
        Effect.gen(function* () {
            const id = `d-${trigger.id}`;

            const before = (yield* store.decisions(thread.key)).find(
                (entry) => entry.id === id
            );

            // The same judgment written again (a restart cut the Eval after its write) is no new one.
            const replaced =
                before !== undefined &&
                (before.kind !== fields.kind ||
                    before.reason !== fields.reason ||
                    before.ticketId !== fields.ticketId);

            const earlier = replaced
                ? [...(before.earlier ?? []), past(before)].slice(-EARLIER_KEPT)
                : (before?.earlier ?? []);

            const judged: Decision = {
                id,
                threadKey: thread.key,
                triggerId: trigger.id,
                policyVersion: policyVersion(policy),
                at: yield* now,
                ...fields,
            };

            const decision: Decision =
                earlier.length > 0 ? { ...judged, earlier } : judged;

            yield* store.saveDecision(decision);

            const said = refusalSentence(
                decision.reason,
                trigger,
                decision.detail
            );

            // A refusal of the Policy is a code in the record: the log line has its sentence too. The terminal of
            // `haumea serve` prints such a line for a reason that a setting changes, by its Source and reason.
            const logged = {
                trigger: trigger.id,
                source: trigger.source,
                kind: decision.kind,
                reason: decision.reason,
            };

            yield* Effect.logInfo(
                "decision",
                said === undefined ? logged : { ...logged, message: said }
            );

            return decision;
        });

export const threadWrites = (store: Store["Service"]) => {
    // Every Thread write reads the Thread again in its transaction, so no write loses a queued Trigger.
    const updateThread = (key: string, change: (thread: Thread) => Thread) =>
        store.transact(
            Effect.gen(function* () {
                const next = change(
                    (yield* store.thread(key)) ?? Membership.emptyThread(key)
                );

                yield* store.saveThread(next);

                return next;
            })
        );

    /** The stored Thread, or an empty one. */
    const threadOf = (key: string) =>
        Effect.map(
            store.thread(key),
            (thread) => thread ?? Membership.emptyThread(key)
        );

    /** Save a membership step: the Ticket and the Thread in one transaction, which joins the caller's. */
    const saveMembership = (step: Membership.Membership) =>
        store.transact(
            store
                .saveTicket(step.ticket)
                .pipe(Effect.andThen(store.saveThread(step.thread)))
        );

    /** Queue a Trigger for an Eval of its primary Thread; the Eval runs after the commit. */
    const queueForEval = (trigger: Trigger, after: After) =>
        Effect.gen(function* () {
            const key = trigger.threads[0];

            yield* updateThread(key, (thread) => enqueued(thread, trigger.id));
            after.push(key);
        });

    return { updateThread, threadOf, saveMembership, queueForEval };
};

/** The Threads whose Eval a command queued: each runs after the commit. */
export type After = Array<string>;

/** The ports and settings the parts read. */
export interface EngineDeps {
    readonly store: Store["Service"];
    readonly policies: PolicySource["Service"];
    readonly assessor: Assessor["Service"];
    readonly executor: Executor["Service"];
    readonly channels: Channels["Service"];
    readonly outbox: Outbox["Service"];
    readonly approvals: Approvals["Service"];
    readonly timers: Timers["Service"];
    readonly effects: EffectQueue["Service"];
    readonly assessmentTimeout: Duration.Duration;
    readonly bindings: Bindings["Service"];
}

/** What a received Trigger became, or where `admit` put it. */
export type Received =
    | "duplicate"
    | "attached"
    | "queued"
    | "approval"
    | "followup"
    | "accepted"
    | "ignored"
    | "stopped"
    | "unavailable";

/** The `triggerIds` of a Decision: set only when the batch had more than one Trigger. */
export const batchIds = (
    batch: ReadonlyArray<Trigger>
): { triggerIds?: ReadonlyArray<string> } =>
    batch.length > 1 ? { triggerIds: batch.map((trigger) => trigger.id) } : {};

/** A Trigger as a Ticket's Input. Only a context message carries the mark; a follow-up has none. */
export const triggerInput = (
    trigger: Trigger,
    at: string,
    context: boolean
): TicketInput => {
    const input: TicketInput = { id: trigger.id, kind: "trigger", at };

    return context ? { ...input, context: true } : input;
};

/** The base of the parts. The facade wires `drain` once the Evals part exists, so a command can start the Evals it queued. */
export const enginePart = (deps: EngineDeps) =>
    Effect.gen(function* () {
        const { store } = deps;
        // Evals that a command queued, started after it commits. The queued Thread is their durable record.
        const background = yield* FiberSet.make();

        const wiring = {
            drain: (_key: string): Effect.Effect<unknown> =>
                Effect.die("the Engine's Evals are not wired yet"),
        };

        const now = Effect.map(Clock.currentTimeMillis, (millis) =>
            new Date(millis).toISOString()
        );

        /** Run `work` as one transaction, then run the Evals it queued. */
        const command = <A>(work: (after: After) => Effect.Effect<A>) =>
            Effect.gen(function* () {
                const after: After = [];
                const result = yield* store.transact(work(after));

                yield* Effect.forEach(
                    after,
                    (key) =>
                        FiberSet.run(
                            background,
                            Effect.asVoid(wiring.drain(key))
                        ),
                    { discard: true }
                );

                return result;
            });

        return {
            ...deps,
            now,
            command,
            ...threadWrites(store),
            decide: decisionWriter(store, now),
            apply: stepInterpreter(deps),
            /** Give the base the Evals' `drain`, so the Evals a command queued run after it commits. */
            wire: (drain: (key: string) => Effect.Effect<unknown>) => {
                wiring.drain = drain;
            },
        };
    });

export type EnginePart = Effect.Success<ReturnType<typeof enginePart>>;
