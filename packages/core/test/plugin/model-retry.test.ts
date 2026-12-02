// Tests the common retry schedule and role metering with a plugin endpoint.
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { modelTurn, toolkitOf } from "../../src/agent/model-request.ts";
import { Llm, withModel } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { completion, transport } from "./model-support.ts";

const endpoint = {
    url: "https://private.example/v1",
    apiKey: "key4",
    model: "private-id",
};

const setup = (http: ReturnType<typeof transport>) =>
    Layer.build(
        Llm.endpoints(
            { worker: endpoint, assessor: endpoint },
            http.layer
        ).pipe(Layer.provideMerge(ModelUsage.layer))
    );

it.effect(
    "uses the agent retry schedule and meters each attempt under the role",
    () =>
        Effect.gen(function* () {
            const http = transport((attempt) =>
                attempt === 1
                    ? {
                          status: 429,
                          body: { error: { message: "busy key4" } },
                      }
                    : { status: 200, body: completion() }
            );

            const context = yield* setup(http);
            const llm = yield* Llm.pipe(Effect.provideContext(context));

            const fiber = yield* modelTurn(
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

            yield* TestClock.adjust("2 seconds");
            expect((yield* Fiber.join(fiber)).text).toBe("pong");
            expect(http.seen).toHaveLength(2);

            const meter = yield* ModelUsage.pipe(
                Effect.provideContext(context)
            );

            expect((yield* meter.snapshot).models["worker"]).toMatchObject({
                calls: 2,
                failed: 1,
            });
        })
);
