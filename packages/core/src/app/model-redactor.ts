// Owns which secrets each answering model was handed: a model's free text and its failures are redacted for those,
// and for nothing else (a plain key or header value of the config is not a secret).
import type { RoleModel } from "../llm/endpoints.ts";
import type { LoadedPlugin } from "../plugins/loaded.ts";
import { isCustomModel } from "../plugins/models.ts";
import { pluginRedactor, secretsOf, type Redactor } from "../plugins/redact.ts";
import { redactorOf } from "../plugins/redact/registry.ts";
import { envReferences, referencesUnder } from "./config/env.ts";
import type { HaumeaConfigValue } from "./config/schema.ts";

/**
 * The redactor of the model that answers a role.
 *
 * - The main endpoint: its `models.apiKey`, when the config read it from an `env:` or `env?:` reference.
 * - An endpoint of a plugin: each secret handed to that plugin that is in the endpoint's `apiKey` or in one of
 *   its header values. So a key behind `env:` is a secret also inside `Bearer <key>`, and a plain value is not.
 * - A custom model (`generate`) is code of a plugin: every secret handed to that plugin.
 */
export const answeringRedactor = (
    config: HaumeaConfigValue,
    plugins: ReadonlyArray<LoadedPlugin>
): ((model: RoleModel) => Redactor) => {
    const main = pluginRedactor(
        referencesUnder(envReferences(config), ["models", "apiKey"])
    );

    return (model) => {
        const owner = plugins.find((plugin) =>
            (plugin.models ?? []).some((entry) => entry === model)
        );

        if (owner === undefined) return main;

        if (isCustomModel(model)) return redactorOf(owner);

        const sent = [
            model.apiKey ?? "",
            ...Object.values(model.headers ?? {}),
        ];

        return pluginRedactor(
            secretsOf(redactorOf(owner)).filter((secret) =>
                sent.some((value) => value.includes(secret.value))
            )
        );
    };
};
