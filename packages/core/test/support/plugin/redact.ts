// Owns the configured plugin fixture shared by redaction regression tests.
import { Effect, Layer, Schema } from "effect";
import { decodeConfig, HaumeaConfig } from "../../../src/app/config.ts";
import { configuredPlugins, Plugins } from "../../../src/plugins/load.ts";
import { API, type Plugin } from "../../../src/plugins/api.ts";

/** The synthetic endpoint that native fetch refuses before any network request. */
export const secret = "SYNTHETIC_SECRET_123";

/** The fixed model-facing failure result. */
export const message =
    "private_fetch failed inside the plugin; its outcome is unknown; the cause is in haumea's log";

const badUrl = () =>
    API.configure({
        settings: API.Settings()(
            "private",
            Schema.Struct({ endpoint: Schema.String })
        ),
        make: ({ endpoint }) => ({
            tools: [
                API.tool({
                    name: "private_fetch",
                    description: "Read a private endpoint",
                    parameters: Schema.Struct({}),
                    run: () =>
                        Effect.promise(async () =>
                            (await fetch(endpoint)).text()
                        ),
                }),
            ],
        }),
    });

/** Load a plugin from the real resolved configuration. */
export const configured = async (
    plugin: Plugin = badUrl,
    endpoint = secret
) => {
    const config = await Effect.runPromise(
        decodeConfig(
            `{
                "models": { "url": "u", "apiKey": "env:MODEL_KEY", "worker": "w", "assessor": "a" },
                "sources": {},
                "policy": { "mode": "observe", "rules": [], "tools": [], "sources": {} },
                "pluginSettings": { "private": { "endpoint": "env:PRIVATE_ENDPOINT" } }
            }`,
            { PRIVATE_ENDPOINT: endpoint, MODEL_KEY: "MODEL_SECRET_456" }
        )
    );

    return Effect.runPromise(
        Plugins.pipe(
            Effect.provide(
                configuredPlugins([{ name: "private", plugin }]).pipe(
                    Layer.provide(Layer.succeed(HaumeaConfig, config))
                )
            )
        )
    );
};
