// Owns role selection of the main endpoint, a named plugin endpoint or a custom plugin model.
import { Data } from "effect";
import type { LoadedPlugin } from "../plugins/loaded.ts";
import {
    type CustomModel,
    type EndpointModel,
    isCustomModel,
} from "../plugins/models.ts";
import { redactedAddress, type Redactor } from "../plugins/redact.ts";
import { redactorOf } from "../plugins/redact/registry.ts";

/** The main endpoint and the two configured role selectors. */
export interface LlmSettings {
    readonly url: string;
    readonly apiKey: string;
    readonly worker: string;
    readonly assessor: string;
}

/** An endpoint selected for a role, without a public plugin name. */
export type ModelEndpoint = Omit<EndpointModel, "name">;

/** What a role runs on: an endpoint, or a custom model that a plugin runs itself. */
export type RoleModel = ModelEndpoint | CustomModel;

/** Both roles resolved before the host starts serving. */
export interface ModelEndpoints {
    readonly worker: RoleModel;
    readonly assessor: RoleModel;
}

/** A role names a plugin endpoint that is not installed. */
export class ModelEndpointError extends Data.TaggedError("ModelEndpointError")<{
    readonly message: string;
}> {}

/** Resolve role selectors. A plain model id still uses the main endpoint. */
export const modelEndpoints = (
    settings: LlmSettings,
    plugins: ReadonlyArray<LoadedPlugin> = []
): ModelEndpoints => {
    const models = plugins.flatMap((plugin) => plugin.models ?? []);

    // A model's name is a text of its plugin: the list shows it with that plugin's secrets replaced.
    const names = plugins.flatMap((plugin) =>
        (plugin.models ?? []).map((entry) => redactorOf(plugin)(entry.name))
    );

    const resolve = (role: "worker" | "assessor"): RoleModel => {
        const selector = settings[role];

        if (!selector.startsWith("plugin:"))
            return {
                url: settings.url,
                apiKey: settings.apiKey,
                model: selector,
            };

        const endpoint = models.find(
            (entry) => entry.name === selector.slice(7)
        );

        if (endpoint !== undefined) return endpoint;
        throw new ModelEndpointError({
            message: `The ${role} model names ${selector}, which no plugin gives. Available plugin models: ${names.join(", ") || "(none)"}.`,
        });
    };

    return { worker: resolve("worker"), assessor: resolve("assessor") };
};

/**
 * Describe each role with its whole address (the host and the path, such as `/v1`), or `custom`: such a model has
 * no host. Credentials stay private: the URL's own are left out with its query, and `answering` gives the redactor
 * of each model's own secrets (`app/layers.ts`).
 */
export const modelEndpointLines = (
    endpoints: ModelEndpoints,
    answering: (model: RoleModel) => Redactor = () => (text) => text
): ReadonlyArray<string> =>
    (["worker", "assessor"] as const).map((role) => {
        const model = endpoints[role];

        return `model ${role}: ${isCustomModel(model) ? "custom" : redactedAddress(model.url, answering(model))}`;
    });
