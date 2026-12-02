// Owns the model turns of the live text tests: the role models on a streaming endpoint, and one worker turn.
import { Effect, Layer } from "effect";
import type { Prompt } from "effect/ai";
import type { HttpClient } from "effect/http";
import type { LiveTexts } from "../../src/agent/live-text.ts";
import { modelTurn, toolkitOf } from "../../src/agent/model-request.ts";
import { modelEndpoints } from "../../src/llm/endpoints.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { Llm, withModel } from "../../src/llm.ts";
import { streamingEndpoint, type Completion } from "./text-support.ts";
import { lookup } from "../plugin/model-custom-support.ts";
import { handedKeys, settings } from "../plugin/model-support.ts";

/** The role models on `layer`, with the usage meter. The main endpoint's key is `main-key`, read from `env:`. */
export const endpointLlm = (layer: Layer.Layer<HttpClient.HttpClient>) =>
    Layer.build(
        Llm.endpoints(
            modelEndpoints(settings),
            layer,
            handedKeys({ MODEL_KEY: settings.apiKey })
        ).pipe(Layer.provideMerge(ModelUsage.layer))
    );

/** One worker turn on `history`. With `texts`, a person watches it under the key `T1`. */
export const turn = (
    llm: Llm["Service"],
    history: ReadonlyArray<Prompt.Message>,
    texts?: LiveTexts
) =>
    modelTurn(
        {
            system: "Be brief.",
            tools: [lookup],
            maxTurns: 1,
            toolExecution: "sequential",
            live: texts === undefined ? undefined : { texts, key: "T1" },
        },
        toolkitOf([lookup]),
        history,
        1
    ).pipe(withModel(llm.worker));

/** A streaming endpoint with the role models on it and their usage meter. */
export const liveSetup = (plain?: Completion) =>
    Effect.gen(function* () {
        const endpoint = streamingEndpoint(plain);
        const context = yield* endpointLlm(endpoint.layer);

        return {
            ...endpoint,
            llm: yield* Llm.pipe(Effect.provideContext(context)),
            usage: yield* ModelUsage.pipe(Effect.provideContext(context)),
        };
    });
