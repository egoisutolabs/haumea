// Tests an endpoint's env-read secrets in its answers, its errors and its plugin's notes, and what is no secret.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { loadPlugin, run } from "../../src/testing.ts";
import { redactorOf } from "../../src/plugins/redact/registry.ts";
import { completion, handedKeys, transport } from "./model-support.ts";

const endpoint = {
    url: "https://private.example/v1",
    apiKey: "key4",
    headers: { "x-private": "private-header" },
    model: "private-id",
};

const endpoints = { worker: endpoint, assessor: endpoint };

// The config read the key and the header value from `env:` references.
const handed = { MODEL_KEY: "key4", MODEL_HEADER: "private-header" };

const setup = (
    http: ReturnType<typeof transport>,
    secrets: Readonly<Record<string, string>> = handed
) =>
    Layer.build(
        Llm.endpoints(endpoints, http.layer, handedKeys(secrets)).pipe(
            Layer.provideMerge(ModelUsage.layer)
        )
    );

describe("model credentials", () => {
    it.effect(
        "redacts four-character env secrets echoed in successful answers",
        () =>
            Effect.gen(function* () {
                const context = yield* setup(
                    transport(() => ({
                        status: 200,
                        body: completion("echo key4 private-header"),
                    }))
                );

                const llm = yield* Llm.pipe(Effect.provideContext(context));

                const answer = yield* llm.worker.generateText({
                    prompt: "ping",
                });

                expect(answer.text).not.toContain("key4");
                expect(answer.text).toBe(
                    "echo [redacted:env:MODEL_KEY] [redacted:env:MODEL_HEADER]"
                );
            })
    );

    it.effect(
        "leaves a plain key and a plain header value in the answer: they are no secrets",
        () =>
            Effect.gen(function* () {
                const context = yield* setup(
                    transport(() => ({
                        status: 200,
                        body: completion("echo key4 private-header"),
                    })),
                    {}
                );

                const llm = yield* Llm.pipe(Effect.provideContext(context));

                const answer = yield* llm.worker.generateText({
                    prompt: "ping",
                });

                expect(answer.text).toBe("echo key4 private-header");
            })
    );

    it.effect(
        "keeps failures retryable without leaking credentials in the error",
        () =>
            Effect.gen(function* () {
                const context = yield* setup(
                    transport(() => ({
                        status: 500,
                        body: {
                            error: { message: "echo key4 private-header" },
                        },
                    }))
                );

                const llm = yield* Llm.pipe(Effect.provideContext(context));

                const error = yield* llm.worker
                    .generateText({ prompt: "ping" })
                    .pipe(Effect.flip);

                expect(error.isRetryable).toBe(true);
                expect(error.message).toContain("redacted");
                expect(JSON.stringify(error)).not.toContain("private-header");
                expect(JSON.stringify(error)).not.toContain("key4");

                const meter = yield* ModelUsage.pipe(
                    Effect.provideContext(context)
                );

                expect((yield* meter.snapshot).models["worker"]).toMatchObject({
                    calls: 1,
                    failed: 1,
                });
            })
    );

    it.effect(
        "removes a handed key from the notes of its plugin, and leaves a plain header value there",
        () =>
            Effect.gen(function* () {
                const plugin = yield* Effect.promise(() =>
                    run(
                        loadPlugin(
                            (h) =>
                                h.plugin({
                                    models: [{ name: "private", ...endpoint }],
                                    notes: "key4 private-header",
                                }),
                            { secrets: { MODEL_KEY: "key4" } }
                        )
                    )
                );

                expect(plugin.notes).toBe(
                    "[redacted:env:MODEL_KEY] private-header"
                );
                expect(redactorOf(plugin)("key4 private-header")).toBe(
                    "[redacted:env:MODEL_KEY] private-header"
                );
            })
    );
});
