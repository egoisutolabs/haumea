// Tests that a plugin endpoint still uses the agent request deadline.
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { modelTurn, toolkitOf } from "../../src/agent/model-request.ts";
import { Llm, withModel } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { completion } from "./model-support.ts";

it.effect(
    "interrupts a hung plugin endpoint after the usual timeout and retries",
    () =>
        Effect.gen(function* () {
            let attempts = 0;
            let interrupted = false;

            const client = HttpClient.make((request) => {
                attempts++;

                if (attempts === 1)
                    return Effect.never.pipe(
                        Effect.onInterrupt(() =>
                            Effect.sync(() => {
                                interrupted = true;
                            })
                        )
                    );

                return Effect.succeed(
                    HttpClientResponse.fromWeb(
                        request,
                        new Response(JSON.stringify(completion()), {
                            headers: { "content-type": "application/json" },
                        })
                    )
                );
            });

            const endpoint = {
                url: "https://plugin.example/v1",
                model: "plugin-model",
            };

            const context = yield* Layer.build(
                Llm.endpoints(
                    { worker: endpoint, assessor: endpoint },
                    Layer.succeed(HttpClient.HttpClient, client)
                ).pipe(Layer.provide(ModelUsage.layer))
            );

            const llm = yield* Llm.pipe(Effect.provideContext(context));

            const request = yield* modelTurn(
                {
                    system: "test",
                    tools: [],
                    maxTurns: 1,
                    toolExecution: "sequential",
                },
                toolkitOf([]),
                [],
                1
            ).pipe(withModel(llm.worker), Effect.forkChild);

            yield* TestClock.adjust("9 minutes");
            expect(attempts).toBe(1);
            expect(interrupted).toBe(false);
            yield* TestClock.adjust("1 minute");
            expect(interrupted).toBe(true);
            yield* TestClock.adjust("2 seconds");
            expect((yield* Fiber.join(request)).text).toBe("pong");
            expect(attempts).toBe(2);
        })
);
