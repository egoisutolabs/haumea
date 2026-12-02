// Owns model example host wiring; plugins themselves use only the public plugin entry.
import { modelHttp } from "./model-http.ts";
import { readFileSync } from "node:fs";
import { loadPlugin, run } from "@haumea/core/testing";
import { Effect, Layer, Schema } from "effect";
import { Tool, Toolkit } from "effect/ai";
import { HttpClient, type HttpClientRequest } from "effect/http";
import { decodeConfig, HaumeaConfig } from "@haumea/core/app/config.ts";
import { configuredModels } from "@haumea/core/app/layers.ts";
import { Plugins } from "@haumea/core/plugins/load.ts";
import { ModelUsage } from "@haumea/core/llm/usage.ts";
import { Llm } from "@haumea/core/llm.ts";

/** Run both configured roles against a recording HTTP client with a scripted answer. */
export const modelExample = async (
    options: {
        worker?: string;
        assessment?: string;
        text?: string;
        encoded?: string;
    } = {}
) => {
    const config = await Effect.runPromise(
        decodeConfig(
            readFileSync(new URL("./haumea.json", import.meta.url), "utf8"),
            { MODEL_KEY: "key+1234" }
        )
    );

    const plugin = await run(
        loadPlugin(new URL("./private-model.mjs", import.meta.url), {
            settings: config.pluginSettings ?? {},
            secrets: { MODEL_KEY: "key+1234" },
        })
    );

    const { seen, client } = modelHttp(options);

    const layer = configuredModels(
        Layer.succeed(HttpClient.HttpClient, client)
    ).pipe(
        Layer.provide(ModelUsage.layer),
        Layer.provide(Layer.succeed(Plugins, [plugin])),
        Layer.provide(
            Layer.succeed(HaumeaConfig, {
                ...config,
                models: {
                    ...config.models,
                    worker: options.worker ?? config.models.worker,
                },
                assessment: {
                    model:
                        options.assessment ??
                        config.assessment?.model ??
                        config.models.assessor,
                },
            })
        )
    );

    const answers = await Effect.runPromise(
        Effect.gen(function* () {
            const llm = yield* Llm;

            const toolkit = Toolkit.make(
                Tool.make("lookup", {
                    parameters: Schema.Struct({ token: Schema.String }),
                    success: Schema.String,
                })
            );

            return [
                yield* llm.worker.generateText({
                    prompt: "Check status.",
                    toolkit,
                    disableToolCallResolution: true,
                }),
                yield* llm.assessor.generateText({
                    prompt: "Assess status.",
                    toolkit,
                    disableToolCallResolution: true,
                }),
            ];
        }).pipe(Effect.provide(layer), Effect.scoped)
    );

    return { seen, answers };
};

/** Read the actual request body to check model choice and credential isolation. */
export const sentBody = (
    request: HttpClientRequest.HttpClientRequest | undefined
): string =>
    request?.body._tag === "Uint8Array"
        ? new TextDecoder().decode(request.body.body)
        : "";
