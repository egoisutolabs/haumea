// The Inbox: Sources admit Triggers here. Admission is durable and fast; routing and Evals run later.
import { Context, Effect, Layer, Queue } from "effect";
import type { Trigger } from "../core/models/trigger.ts";

/**
 * Where Sources put received Triggers. `admit` returns when the Trigger is stored with its routing marked
 * as not done, so a Source answers its sender only after that. A webhook never waits for an Eval.
 */
export class Inbox extends Context.Service<
    Inbox,
    {
        readonly admit: (trigger: Trigger) => Effect.Effect<void>;
        /** A Thread the Source watches closed, such as a merged pull request, at `at` (dsh `threadClosed`). */
        readonly threadClosed: (
            threadKey: string,
            outcome: "merged" | "closed",
            at: string
        ) => Effect.Effect<void>;
        /** A Thread that closed is open again, such as a pull request that a person opened again. */
        readonly threadReopened: (threadKey: string) => Effect.Effect<void>;
    }
>()("haumea/Inbox") {}

/** A Thread close a Source reported. */
export interface ThreadClose {
    readonly threadKey: string;
    readonly outcome: "merged" | "closed";
    readonly at: string;
}

/** Admitted Triggers on their way to routing. The runtime takes them; a restart routes the ones it lost. */
export class Admitted extends Context.Service<Admitted, Queue.Queue<Trigger>>()(
    "haumea/Admitted"
) {
    static readonly layer = Layer.effect(Admitted, Queue.unbounded<Trigger>());
}

/** An Inbox that only collects what it is given, for tests of Sources. */
export const collectingInbox = (
    into: Array<Trigger>,
    closes: Array<ThreadClose> = [],
    reopened: Array<string> = []
) =>
    Layer.succeed(Inbox, {
        admit: (trigger) => Effect.sync(() => void into.push(trigger)),
        threadClosed: (threadKey, outcome, at) =>
            Effect.sync(() => void closes.push({ threadKey, outcome, at })),
        threadReopened: (threadKey) =>
            Effect.sync(() => void reopened.push(threadKey)),
    });
