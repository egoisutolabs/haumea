// Tests named endpoints, startup rejection, and credentials resolved from plugin settings.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HaumeaConfig } from "../../src/app/config.ts";
import { configuredModels } from "../../src/app/layers.ts";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { modelEndpoints } from "../../src/llm/endpoints.ts";
import { definePlugin } from "../../src/plugins/contribution.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { config, settings, transport, requestBody } from "./model-support.ts";

const endpoint = {
    name: "private",
    url: "https://private.example/api/v1",
    apiKey: "private-key",
    headers: { "x-tenant": "tenant-secret" },
    model: "private-model",
};

const plugin = loadedPlugin("test", definePlugin({ models: [endpoint] }));

describe("plugin model endpoints", () => {
    it.effect("routes each role to its endpoint and counts usage by role", () =>
        Effect.gen(function* () {
            const http = transport();

            const context = yield* Layer.build(
                Llm.endpoints(
                    modelEndpoints({ ...settings, worker: "plugin:private" }, [
                        plugin,
                    ]),
                    http.layer
                ).pipe(Layer.provideMerge(ModelUsage.layer))
            );

            const llm = yield* Llm.pipe(Effect.provideContext(context));
            yield* llm.worker.generateText({ prompt: "ping" });
            yield* llm.assessor.generateText({ prompt: "ping" });
            expect(http.seen.map((request) => request.url)).toEqual([
                "https://private.example/api/v1/chat/completions",
                "https://main.example/v1/chat/completions",
            ]);
            expect(http.seen[0]?.headers).toMatchObject({
                authorization: "Bearer private-key",
                "x-tenant": "tenant-secret",
            });
            expect(http.seen[1]?.headers["authorization"]).toBe(
                "Bearer main-key"
            );
            expect(http.seen[1]?.headers["x-tenant"]).toBeUndefined();
            expect(requestBody(http.seen[0])).toContain(
                '"model":"private-model"'
            );
            expect(requestBody(http.seen[0])).not.toContain("private-key");
            expect(requestBody(http.seen[1])).toContain(
                '"model":"assessor-id"'
            );

            const meter = yield* ModelUsage.pipe(
                Effect.provideContext(context)
            );

            expect((yield* meter.snapshot).models).toMatchObject({
                worker: { calls: 1, inputTokens: 11, outputTokens: 3 },
                assessor: { calls: 1, inputTokens: 11 },
            });
        })
    );

    it.effect(
        "honors assessment.model and permits an endpoint without credentials",
        () =>
            Effect.gen(function* () {
                const http = transport();

                const local = loadedPlugin(
                    "local",
                    definePlugin({
                        models: [
                            {
                                name: "local",
                                url: "http://local.example/v1",
                                model: "local-id",
                            },
                        ],
                    })
                );

                const layer = configuredModels(http.layer).pipe(
                    Layer.provide(ModelUsage.layer),
                    Layer.provide(
                        Layer.succeed(HaumeaConfig, {
                            ...config,
                            assessment: { model: "plugin:local" },
                        })
                    ),
                    Layer.provide(Layer.succeed(Plugins, [local]))
                );

                const context = yield* Layer.build(layer);
                const llm = yield* Llm.pipe(Effect.provideContext(context));
                yield* llm.assessor.generateText({ prompt: "ping" });
                expect(http.seen[0]?.url).toBe(
                    "http://local.example/v1/chat/completions"
                );
                expect(http.seen[0]?.headers["authorization"]).toBeUndefined();
                expect(requestBody(http.seen[0])).toContain(
                    '"model":"local-id"'
                );
            })
    );

    it.effect(
        "stops startup for a missing endpoint and lists the available names",
        () =>
            Effect.gen(function* () {
                const layer = configuredModels(transport().layer).pipe(
                    Layer.provide(ModelUsage.layer),
                    Layer.provide(
                        Layer.succeed(HaumeaConfig, {
                            ...config,
                            models: { ...settings, worker: "plugin:missing" },
                        })
                    ),
                    Layer.provide(Layer.succeed(Plugins, [plugin]))
                );

                const error = yield* Layer.build(layer).pipe(Effect.flip);
                expect(error.message).toContain(
                    "worker model names plugin:missing"
                );
                expect(error.message).toContain(
                    "Available plugin models: private"
                );
            })
    );
});
