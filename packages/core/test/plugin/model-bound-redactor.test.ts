// Owns the rule that an endpoint's answer is redacted for that endpoint's own key, and for nothing else.
import { Effect, Layer } from "effect";
import { expect, it } from "vitest";
import { HaumeaConfig } from "../../src/app/config.ts";
import { configuredModels } from "../../src/app/layers.ts";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { configured } from "../support/plugin/redact.ts";
import { completion, config, transport } from "./model-support.ts";

it("redacts the answering endpoint's env key in its answer, and leaves a plain header value and the main key", async () => {
    const secret = "abc12";

    // The plugin reads its endpoint's key from the `env:` reference of its settings; `other-key` is a plain word.
    const plugins = await configured(
        (h) =>
            h.configure({
                settings: h.Settings()(
                    "private",
                    h.Schema.Struct({ endpoint: h.Schema.String })
                ),
                make: ({ endpoint }) => ({
                    models: [
                        {
                            name: "private",
                            model: "answer",
                            url: "https://example.test/v1",
                            apiKey: endpoint,
                            headers: { "x-org": "other-key" },
                        },
                    ],
                }),
            }),
        secret
    );

    const http = transport(() => ({
        status: 200,
        body: completion(`${secret} other-key MODEL_SECRET_456`),
    }));

    const layer = configuredModels(http.layer).pipe(
        Layer.provide(
            Layer.mergeAll(
                ModelUsage.layer,
                Layer.succeed(Plugins, plugins),
                Layer.succeed(HaumeaConfig, {
                    ...config,
                    models: { ...config.models, worker: "plugin:private" },
                })
            )
        )
    );

    const answer = await Effect.runPromise(
        Effect.scoped(
            Effect.gen(function* () {
                const llm = yield* Llm;

                return yield* llm.worker.generateText({ prompt: "ping" });
            }).pipe(Effect.provide(layer))
        )
    );

    expect(answer.text).toBe(
        "[redacted:env:PRIVATE_ENDPOINT] other-key MODEL_SECRET_456"
    );
});
