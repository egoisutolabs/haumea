// Tests of a failed model call as a person meets it outside the dashboard: the Report of the Ticket and the log
// lines at warning level say what happened in plain words, with no error class name.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Logger, Layer } from "effect";
import { AiError, LanguageModel, Prompt } from "effect/ai";
import { modelTurn, toolkitOf } from "../src/agent/model-request.ts";
import { HealthBoard } from "../src/core/health.ts";
import { failureText } from "../src/executor/run-failures.ts";
import { Llm } from "../src/llm.ts";
import { plainFailure } from "../src/llm/health.ts";
import { ModelUsage } from "../src/llm/usage.ts";

const LIBRARY = /AiError|TransportError|OpenAiClient|AuthenticationError/;

const failure = (reason: AiError.AiError["reason"]) =>
    new AiError.AiError({
        module: "OpenAiClient",
        method: "createResponse",
        reason,
    });

const unreachable = failure(
    new AiError.NetworkError({
        reason: "TransportError",
        method: "POST",
        url: "http://127.0.0.1:9/v1/chat/completions",
        description: "A network error occurred.",
    })
);

const badKey = failure(new AiError.AuthenticationError({ kind: "InvalidKey" }));

/** Run `work` and answer the warnings it logged, as one text. */
const warnings = <A, E>(work: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
        const lines: Array<string> = [];

        yield* work.pipe(
            Effect.result,
            Effect.provide(
                Logger.layer([
                    Logger.make((event) => {
                        if (event.logLevel === "Warn")
                            lines.push(JSON.stringify(event.message));
                    }),
                ])
            )
        );

        return lines.join("\n");
    });

describe("a failed model call in words", () => {
    it("says in one line what happened and what to do", () => {
        expect(unreachable.message).toMatch(LIBRARY);
        expect(plainFailure(unreachable)).toBe(
            "The model endpoint http://127.0.0.1:9 did not answer. Check that it runs and that `models.url` in haumea.json is its address (the secret LITELLM_URL in a new setup)."
        );
    });

    it("tells the person of a Ticket why the model did not take the request, without a class name", () => {
        const text = failureText(badKey);

        expect(text).toContain("The model endpoint refused the key (401).");
        expect(text).toContain("models.apiKey");
        expect(text).not.toMatch(LIBRARY);
    });

    it.effect(
        "logs the warning of a failed request of the agent loop as the plain sentence",
        () =>
            Effect.gen(function* () {
                const model = yield* LanguageModel.make({
                    generateText: () => Effect.fail(badKey),
                    streamText: () => {
                        throw new Error("not used");
                    },
                });

                const logged = yield* warnings(
                    modelTurn(
                        {
                            system: "You are a test.",
                            tools: [],
                            maxTurns: 1,
                            toolExecution: "sequential",
                        },
                        toolkitOf([]),
                        Prompt.make("ping").content,
                        1
                    ).pipe(
                        Effect.provideService(
                            LanguageModel.LanguageModel,
                            model
                        )
                    )
                );

                expect(logged).toContain("model call failed");
                expect(logged).toContain("The model endpoint refused the key");
                expect(logged).not.toMatch(LIBRARY);
            })
    );

    it.live(
        "logs the warning of a role's failed request as the plain sentence",
        () =>
            Effect.gen(function* () {
                const context = yield* Layer.build(
                    Llm.layer({
                        url: "http://127.0.0.1:9/v1",
                        apiKey: "sk-test",
                        worker: "w",
                        assessor: "a",
                    }).pipe(
                        Layer.provideMerge(
                            Layer.mergeAll(ModelUsage.layer, HealthBoard.layer)
                        )
                    )
                );

                const llm = yield* Llm.pipe(Effect.provideContext(context));

                const logged = yield* warnings(
                    llm.worker.generateText({ prompt: "ping" })
                );

                expect(logged).toContain("model request failed");
                expect(logged).toContain(
                    "The model endpoint http://127.0.0.1:9 did not answer."
                );
                expect(logged).not.toMatch(LIBRARY);
            })
    );
});
