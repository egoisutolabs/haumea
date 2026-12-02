// Owns model protocol fields that must survive credential redaction.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { transport } from "./model-support.ts";

const endpoint = { url: "https://private.example/v1", model: "private-id" };

describe("model protocol fields", () => {
    it.effect("keeps the assistant role when a credential matches it", () =>
        Effect.gen(function* () {
            const model = { ...endpoint, apiKey: "assistant" };

            const context = yield* Layer.build(
                Llm.endpoints(
                    { worker: model, assessor: model },
                    transport().layer
                ).pipe(Layer.provide(ModelUsage.layer))
            );

            const llm = yield* Llm.pipe(Effect.provideContext(context));
            expect(
                (yield* llm.worker.generateText({ prompt: "ping" })).text
            ).toBe("pong");
        })
    );
    it.effect(
        "keeps authentication failures non-retryable when a credential matches their tag",
        () =>
            Effect.gen(function* () {
                const model = { ...endpoint, apiKey: "AuthenticationError" };

                const http = transport(() => ({
                    status: 401,
                    body: { error: { message: "bad key" } },
                }));

                const context = yield* Layer.build(
                    Llm.endpoints(
                        { worker: model, assessor: model },
                        http.layer
                    ).pipe(Layer.provide(ModelUsage.layer))
                );

                const llm = yield* Llm.pipe(Effect.provideContext(context));

                const error = yield* llm.worker
                    .generateText({ prompt: "ping" })
                    .pipe(Effect.flip);

                expect(error.isRetryable).toBe(false);
            })
    );
});
