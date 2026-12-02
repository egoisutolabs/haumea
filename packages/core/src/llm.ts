// Owns the worker and assessor model services and their role-based usage counts.
import { Context, Effect, Layer } from "effect";
import { LanguageModel, type Response } from "effect/ai";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { ModelSilence } from "./agent/model-request.ts";
import { ModelUsage } from "./llm/usage.ts";

import { endpointModel } from "./llm/client.ts";
import {
    modelEndpoints,
    type LlmSettings,
    type ModelEndpoints,
    type RoleModel,
} from "./llm/endpoints.ts";
import {
    type AskedModel,
    type ModelHealth,
    modelHealth,
} from "./llm/health.ts";
import { redactModel, redactModelError } from "./llm/redact.ts";
import { type CustomModel, isCustomModel } from "./plugins/models.ts";
import { customModel } from "./plugins/models/adapter.ts";
import { redactedOrigin, type Redactor } from "./plugins/redact.ts";
import { modelOwnerOf } from "./plugins/redact/registry.ts";

/** The main endpoint and role selectors. */
export type { LlmSettings } from "./llm/endpoints.ts";

/**
 * The redactor of the model that answers a role: the secrets that the host handed to that model. The config knows
 * them (`app/layers.ts`); without a config, nothing is a secret.
 */
export type AnsweringRedactor = (model: RoleModel) => Redactor;

/** How a sentence names a plugin's own model: with its name, and its plugin when the loader knows it. */
const customSubject = (model: CustomModel): string => {
    const plugin = modelOwnerOf(model);

    return plugin === undefined
        ? `The plugin's model ${model.name}`
        : `The model ${model.name} of the plugin ${plugin}`;
};

/**
 * The model of one role. The free text of its answers and its failures are redacted for the secrets that the
 * host handed to it. Its tool calls are never rewritten.
 */
const roleModel = (
    name: string,
    model: RoleModel,
    usage: ModelUsage["Service"],
    answering: AnsweringRedactor
) => {
    const redact = answering(model);

    const made = isCustomModel(model)
        ? customModel(model, redact).pipe(
              Effect.map((custom) => redactModel(custom, redact))
          )
        : endpointModel(model, redact);

    // The health board names the endpoint by its origin, with its own secrets replaced.
    const asked: AskedModel = isCustomModel(model)
        ? { subject: customSubject(model), custom: true }
        : {
              subject: `The model endpoint ${redactedOrigin(model.url, redact)}`,
              model: model.model,
          };

    return Effect.all([made, modelHealth(name, asked)]).pipe(
        Effect.map(([ready, board]) => {
            const watched = metered(name, ready, usage, redact, board);

            askedBy.set(watched, asked);

            return watched;
        })
    );
};

/**
 * `model` with each `generateText` request counted on the meter under `name`: its tokens, or that it failed. The
 * role's entry on the health board follows: a request the endpoint fails turns it `degraded`, the next answer `ok`.
 */
const metered = (
    name: string,
    model: LanguageModel.LanguageModel,
    usage: ModelUsage["Service"],
    redact: Redactor,
    health: ModelHealth
): LanguageModel.LanguageModel => {
    const watched: LanguageModel.LanguageModel = {
        ...model,
        // SAFETY: the options pass through unchanged and the answer is the model's own, so each overload keeps its
        // types; only the two taps are added.
        generateText: ((
            options: Parameters<LanguageModel.LanguageModel["generateText"]>[0]
        ) =>
            model.generateText(options).pipe(
                Effect.mapError((error) => redactModelError(error, redact)),
                Effect.tap((answer: { readonly usage: Response.Usage }) =>
                    usage.record(name, {
                        inputTokens: answer.usage.inputTokens.total,
                        cachedTokens: answer.usage.inputTokens.cacheRead,
                        outputTokens: answer.usage.outputTokens.total,
                    })
                ),
                Effect.tap(() => health.answered),
                Effect.tapError((error) =>
                    usage
                        .record(name, { failed: true })
                        .pipe(Effect.andThen(health.failed(error)))
                ),
                // A cut alone says nothing: the one who cut the request for time says so (`silent`, `silentIfCut`).
                Effect.onInterrupt(() => health.cut)
            )) as LanguageModel.LanguageModel["generateText"],
    };

    healthOf.set(watched, health);

    return watched;
};

const askedBy = new WeakMap<LanguageModel.LanguageModel, AskedModel>();

/** How a sentence about a role's model names it: its endpoint, or its plugin. Nothing for a model of no role. */
export const askedOf = (model: LanguageModel.LanguageModel): AskedModel =>
    askedBy.get(model) ?? {};

/** The health entry of each role's model, for the callers that give a model request its time limit. */
const healthOf = new WeakMap<LanguageModel.LanguageModel, ModelHealth>();

/**
 * Tell the health board that an assessment on `model` did not finish in time. The role turns `degraded` only when
 * a model request was cut by that limit: an assessment can also lose its time in a tool call.
 */
export const assessmentExpired = (
    model: LanguageModel.LanguageModel
): Effect.Effect<void> => healthOf.get(model)?.silentIfCut ?? Effect.void;

/** The language model of the Executors and the language model of the assessor. */
export class Llm extends Context.Service<
    Llm,
    {
        readonly worker: LanguageModel.LanguageModel;
        readonly assessor: LanguageModel.LanguageModel;
    }
>()("haumea/Llm") {
    /** Main-endpoint models; callers may supply an HTTP client layer for tests. */
    static readonly layer = (
        settings: LlmSettings,
        http: Layer.Layer<HttpClient.HttpClient> = FetchHttpClient.layer
    ) => Llm.endpoints(modelEndpoints(settings), http);

    /** Resolved models share the usage meter, with a separate client and redactor for each model. */
    static readonly endpoints = (
        endpoints: ModelEndpoints,
        http: Layer.Layer<HttpClient.HttpClient> = FetchHttpClient.layer,
        answering: AnsweringRedactor = () => (text) => text
    ) =>
        Layer.effect(
            Llm,
            Effect.gen(function* () {
                const usage = yield* ModelUsage;

                return {
                    worker: yield* roleModel(
                        "worker",
                        endpoints.worker,
                        usage,
                        answering
                    ),
                    assessor: yield* roleModel(
                        "assessor",
                        endpoints.assessor,
                        usage,
                        answering
                    ),
                };
            })
        ).pipe(Layer.provide(http));
}

/**
 * Run an Effect that needs a `LanguageModel` with one of the two models. A request of it that gets no answer
 * within its time limit (`agent/model-request.ts`) turns the role `degraded` on the health board.
 */
export const withModel =
    (model: LanguageModel.LanguageModel) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
            Effect.provideService(LanguageModel.LanguageModel, model),
            Effect.provideService(
                ModelSilence,
                healthOf.get(model)?.silent ?? Effect.void
            )
        );
