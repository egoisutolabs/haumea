// Tests of a model endpoint that takes a request and never answers: the one who gave the request its time limit
// says so, and the role's entry on the health board turns `degraded` with a plain cause, as for a failed request.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { Prompt } from "effect/ai";
import { HttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import {
    MODEL_TIMEOUT,
    modelTurn,
    toolkitOf,
} from "../src/agent/model-request.ts";
import { HealthBoard } from "../src/core/health.ts";
import { assessmentExpired, Llm, withModel } from "../src/llm.ts";
import { modelBoardName } from "../src/llm/health.ts";
import { ModelUsage } from "../src/llm/usage.ts";

/** An HTTP client that takes each request and never answers it. */
const neverAnswers = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make(() => Effect.never)
);

const started = Effect.gen(function* () {
    const context = yield* Layer.build(
        Llm.layer(
            {
                url: "http://models.example/v1",
                apiKey: "sk-test",
                worker: "worker-model",
                assessor: "judge-model",
            },
            neverAnswers
        ).pipe(
            Layer.provideMerge(
                Layer.mergeAll(ModelUsage.layer, HealthBoard.layer)
            )
        )
    );

    const board = yield* HealthBoard.pipe(Effect.provideContext(context));

    return {
        llm: yield* Llm.pipe(Effect.provideContext(context)),
        entry: (role: string) =>
            Effect.map(board.all, (all) => all[modelBoardName(role)]),
    };
});

const spec = {
    system: "You are a test.",
    tools: [],
    maxTurns: 1,
    toolExecution: "sequential" as const,
};

describe("a model that takes a request and never answers", () => {
    it.effect(
        "turns the worker degraded with a plain cause when a request passes its time limit",
        () =>
            Effect.gen(function* () {
                const { llm, entry } = yield* started;

                const turn = yield* modelTurn(
                    spec,
                    toolkitOf([]),
                    Prompt.make("ping").content,
                    1
                ).pipe(withModel(llm.worker), Effect.forkChild);

                yield* TestClock.adjust("9 minutes");
                expect((yield* entry("worker"))?.state).toBe("ok");

                yield* TestClock.adjust(MODEL_TIMEOUT);

                const worker = yield* entry("worker");

                expect(worker?.state).toBe("degraded");
                expect(worker?.detail).toBe(
                    "The model endpoint http://models.example gave no answer in time. Check that it runs and is not overloaded. haumea asks again by itself."
                );
                expect(worker?.detail).not.toMatch(/AiError|TransportError/);
                // The other role made no request.
                expect((yield* entry("assessor"))?.state).toBe("ok");
                yield* Fiber.interrupt(turn);
            })
    );

    it.effect(
        "turns the assessor degraded when an assessment is cut for time while its model request waits",
        () =>
            Effect.gen(function* () {
                const { llm, entry } = yield* started;

                // The Engine's part: the time limit of an assessment, and the word to the assessor after it.
                const assessment = yield* llm.assessor
                    .generateText({ prompt: "judge this" })
                    .pipe(
                        Effect.timeout("60 seconds"),
                        Effect.catch(() => assessmentExpired(llm.assessor)),
                        Effect.forkChild
                    );

                yield* TestClock.adjust("60 seconds");
                yield* Fiber.join(assessment);

                expect(yield* entry("assessor")).toMatchObject({
                    state: "degraded",
                    detail: expect.stringContaining(
                        "The model endpoint http://models.example gave no answer in time."
                    ),
                });
            })
    );

    it.effect(
        "leaves the role as it is when a request is cut by a stop, and when an assessment lost its time elsewhere",
        () =>
            Effect.gen(function* () {
                const { llm, entry } = yield* started;

                const request = yield* llm.worker
                    .generateText({ prompt: "ping" })
                    .pipe(Effect.forkChild);

                yield* TestClock.adjust("1 minute");
                // A person stopped the Ticket: nobody says that the model hangs.
                yield* Fiber.interrupt(request);
                expect((yield* entry("worker"))?.state).toBe("ok");

                // No request of the assessor was cut: the assessment's time went to something else.
                yield* assessmentExpired(llm.assessor);
                expect((yield* entry("assessor"))?.state).toBe("ok");
            })
    );
});
