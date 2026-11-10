// The model service: two language models behind one LiteLLM proxy, through the OpenAI-compatible API.
import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai-compat";
import { Context, Effect, Layer, Redacted } from "effect";
import { LanguageModel, type Response } from "effect/ai";
import { FetchHttpClient } from "effect/http";
import { ModelUsage } from "./llm-usage.ts";

/** Where the models are: the LiteLLM URL and key, and the model names of the Executors and the assessor. */
export interface LlmSettings {
    readonly url: string;
    readonly apiKey: string;
    readonly worker: string;
    readonly assessor: string;
}

/** `model` with each `generateText` request counted on the meter under `name`: its tokens, or that it failed. */
const metered = (
    name: string,
    model: LanguageModel.LanguageModel,
    usage: ModelUsage["Service"]
): LanguageModel.LanguageModel => ({
    ...model,
    // SAFETY: the options pass through unchanged and the answer is the model's own, so each overload keeps its
    // types; only the two taps are added.
    generateText: ((
        options: Parameters<LanguageModel.LanguageModel["generateText"]>[0]
    ) =>
        model.generateText(options).pipe(
            Effect.tap((answer: { readonly usage: Response.Usage }) =>
                usage.record(name, {
                    inputTokens: answer.usage.inputTokens.total,
                    cachedTokens: answer.usage.inputTokens.cacheRead,
                    outputTokens: answer.usage.outputTokens.total,
                })
            ),
            Effect.tapError(() => usage.record(name, { failed: true }))
        )) as LanguageModel.LanguageModel["generateText"],
});

/** The language model of the Executors and the language model of the assessor. */
export class Llm extends Context.Service<
    Llm,
    {
        readonly worker: LanguageModel.LanguageModel;
        readonly assessor: LanguageModel.LanguageModel;
    }
>()("haumea/Llm") {
    /** Both models, with one LiteLLM client. */
    static readonly layer = (settings: LlmSettings) =>
        Layer.effect(
            Llm,
            Effect.gen(function* () {
                const usage = yield* ModelUsage;

                return {
                    worker: metered(
                        "worker",
                        yield* OpenAiLanguageModel.make({
                            model: settings.worker,
                        }),
                        usage
                    ),
                    assessor: metered(
                        "assessor",
                        yield* OpenAiLanguageModel.make({
                            model: settings.assessor,
                        }),
                        usage
                    ),
                };
            })
        ).pipe(
            Layer.provide(
                OpenAiClient.layer({
                    apiUrl: settings.url,
                    apiKey: Redacted.make(settings.apiKey),
                })
            ),
            Layer.provide(FetchHttpClient.layer)
        );
}

/** Run an Effect that needs a `LanguageModel` with one of the two models. */
export const withModel = (model: LanguageModel.LanguageModel) =>
    Effect.provideService(LanguageModel.LanguageModel, model);
