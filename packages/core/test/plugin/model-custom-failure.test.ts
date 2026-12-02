// Tests the failures of a custom plugin model: a response that breaks the contract, and a model that throws.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { customLlm, workerTurn } from "./model-custom-support.ts";

const call = { id: "c1", name: "lookup", arguments: { service: "checkout" } };

describe("a custom plugin model that fails", () => {
    it.effect("fails a malformed response by name and tries again", () =>
        Effect.gen(function* () {
            let attempts = 0;

            // SAFETY: a plugin in plain JavaScript can answer anything; this answer breaks the contract on purpose.
            const bad = { toolCalls: [{ ...call, arguments: "x" }] } as never;

            const context = yield* customLlm(() =>
                Effect.sync(() => (++attempts === 1 ? bad : { text: "pong" }))
            );

            const llm = yield* Llm.pipe(Effect.provideContext(context));

            const error = yield* llm.worker
                .generateText({ prompt: "ping" })
                .pipe(Effect.flip);

            expect(error.message).toContain('The plugin model "rules"');
            expect(error.message).toContain('["toolCalls"][0]["arguments"]');
            expect(error.isRetryable).toBe(true);

            attempts = 0;
            const turn = yield* Effect.forkChild(workerTurn(llm, []));
            yield* TestClock.adjust("2 seconds");
            expect((yield* Fiber.join(turn)).text).toBe("pong");

            const meter = yield* ModelUsage.pipe(
                Effect.provideContext(context)
            );

            expect((yield* meter.snapshot).models["worker"]).toMatchObject({
                calls: 3,
                failed: 2,
            });
        })
    );

    it.effect("reports a throwing model as a failure that can pass", () =>
        Effect.gen(function* () {
            const context = yield* customLlm(() => {
                throw new Error("upstream is down");
            });

            const llm = yield* Llm.pipe(Effect.provideContext(context));

            const error = yield* llm.worker
                .generateText({ prompt: "ping" })
                .pipe(Effect.flip);

            expect(error.message).toContain(
                'The plugin model "rules" failed: upstream is down'
            );
            expect(error.isRetryable).toBe(true);
        })
    );
});
