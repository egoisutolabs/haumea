// The Inbox of the running process: admit each Trigger with the Engine, then hand the ones that wait for an Eval
// to the Eval pump.
import { Effect, Layer, Queue } from "effect";
import { Engine, type EngineForSources } from "../core/engine.ts";
import { Admitted, Inbox } from "../sources/inbox.ts";

/** Admission and routing are one transaction. Evals run in the pump, so a Source answers its sender at once. */
export const IntakeLive = Layer.effect(
    Inbox,
    Effect.gen(function* () {
        const engine: EngineForSources = yield* Engine;
        const admitted = yield* Admitted;

        return {
            admit: (trigger) =>
                Effect.gen(function* () {
                    // A queued Thread is durable: a restart runs its Eval even if this offer is lost.
                    if ((yield* engine.admit(trigger)) === "queued")
                        yield* Queue.offer(admitted, trigger);
                }),
            threadClosed: engine.threadClosed,
            threadReopened: engine.threadReopened,
        };
    })
);
