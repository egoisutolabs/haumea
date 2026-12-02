// Tests that a custom plugin model is told to stop: at the model deadline and when its caller is interrupted.
import { expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Llm } from "../../src/llm.ts";
import { customLlm, workerTurn } from "./model-custom-support.ts";

/** A model that hangs on its first request, and says when that request began and whether it was aborted. */
const hanging = () => {
    const state = { attempts: 0, aborted: false, began: () => {} };

    const begun = new Promise<void>((resolve) => {
        state.began = resolve;
    });

    const generate = () =>
        Effect.suspend(() => {
            if (++state.attempts > 1) return Effect.succeed({ text: "pong" });

            state.began();

            // The host interrupts the work when it stops waiting: no signal is needed.
            return Effect.never.pipe(
                Effect.onInterrupt(() =>
                    Effect.sync(() => {
                        state.aborted = true;
                    })
                )
            );
        });

    return { state, begun, generate };
};

it.effect(
    "aborts a hung custom model at the usual timeout and tries again",
    () =>
        Effect.gen(function* () {
            const { state, generate } = hanging();
            const context = yield* customLlm(generate);
            const llm = yield* Llm.pipe(Effect.provideContext(context));
            const turn = yield* Effect.forkChild(workerTurn(llm, []));

            yield* TestClock.adjust("9 minutes");
            expect(state.attempts).toBe(1);
            expect(state.aborted).toBe(false);
            yield* TestClock.adjust("1 minute");
            expect(state.aborted).toBe(true);
            yield* TestClock.adjust("2 seconds");
            expect((yield* Fiber.join(turn)).text).toBe("pong");
            expect(state.attempts).toBe(2);
        })
);

it.effect("aborts the signal when the caller is interrupted", () =>
    Effect.gen(function* () {
        const { state, begun, generate } = hanging();
        const context = yield* customLlm(generate);
        const llm = yield* Llm.pipe(Effect.provideContext(context));

        const request = yield* Effect.forkChild(
            llm.worker.generateText({ prompt: "ping" })
        );

        yield* Effect.promise(() => begun);
        expect(state.aborted).toBe(false);
        yield* Fiber.interrupt(request);
        expect(state.aborted).toBe(true);
    })
);
