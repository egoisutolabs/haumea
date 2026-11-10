// What every part of the Engine shares (dsh's `EnginePart`): the ports, the clock, one transaction per command with
// the work that follows its commit, the interpreter of lifecycle steps, and the small writes of Threads and Decisions.
import { Clock, type Duration, Effect, FiberSet } from "effect";
import type { Approvals } from "../approvals.ts";
import type { EffectQueue } from "../effects.ts";
import type { TicketInput } from "../models/ticket.ts";
import type { Trigger } from "../models/trigger.ts";
import type {
    Assessor,
    Bindings,
    Channels,
    Executor,
    Outbox,
    PolicySource,
    Store,
} from "../ports.ts";
import type { Timers } from "../timers.ts";
import { stepInterpreter } from "./apply.ts";
import { decisionWriter } from "./decisions.ts";
import { threadWrites } from "./threads.ts";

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
