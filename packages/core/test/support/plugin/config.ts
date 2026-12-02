// Owns a real decoded config and its loaded plugins for tests of secrets at each crossing.
import { Effect, Layer, Schema } from "effect";
import { decodeConfig, HaumeaConfig } from "../../../src/app/config.ts";
import { configuredPlugins, Plugins } from "../../../src/plugins/load.ts";
import type { Plugin } from "../../../src/plugins/api.ts";
import type { PluginParts } from "../../../src/plugin.ts";
import { API } from "../../../src/plugins/api.ts";

/** Decode a config whose plugin `rota` has these settings, with this environment. */
export const rotaConfig = (
    settings: Record<string, string>,
    env: Record<string, string> = {}
) =>
    Effect.runPromise(
        decodeConfig(
            JSON.stringify({
                models: {
                    url: "https://main.example/v1",
                    apiKey: "env:MODEL_KEY",
                    worker: "w",
                    assessor: "a",
                },
                sources: {},
                policy: { mode: "observe", rules: [], tools: [], sources: {} },
                pluginSettings: { rota: settings },
            }),
            { MODEL_KEY: "MODEL_SECRET_456", ...env }
        )
    );

/** The plugin `rota`, built from its settings entry. */
export const rota = (
    make: (settings: Readonly<Record<string, string>>) => PluginParts
): Plugin => {
    return () =>
        API.configure({
            settings: API.Settings()(
                "rota",
                Schema.Record(Schema.String, Schema.String)
            ),
            make,
        });
};

/** The layer that loads `plugin` as startup does, from a decoded config. */
export const rotaLayer = (
    plugin: Plugin,
    config: typeof HaumeaConfig.Service
) =>
    configuredPlugins([{ name: "rota", plugin }]).pipe(
        Layer.provideMerge(Layer.succeed(HaumeaConfig, config))
    );

/** Load `rota` with the secret `TOKEN` in its setting `token`, as startup does. */
export const loadRota = async (
    make: (settings: Readonly<Record<string, string>>) => PluginParts,
    token = "abc12"
) =>
    Effect.runPromise(
        Plugins.pipe(
            Effect.provide(
                rotaLayer(
                    rota(make),
                    await rotaConfig({ token: "env:TOKEN" }, { TOKEN: token })
                )
            )
        )
    );
