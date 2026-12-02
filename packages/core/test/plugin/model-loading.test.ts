// Tests model names in settings-based plugin loading and conflict checks.
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { definePlugin } from "../../src/plugins/contribution.ts";
import { partsLine } from "../../src/plugins/loaded.ts";
import { loadPlugins } from "../../src/plugins/load.ts";

const endpoint = {
    name: "private",
    url: "https://private.example/v1",
    model: "private-model",
};

describe("loaded plugin models", () => {
    it.effect(
        "loads models from typed settings and lists only their names",
        () =>
            Effect.gen(function* () {
                const plugins = yield* loadPlugins({
                    files: [],
                    bundled: [
                        {
                            name: "configured",
                            plugin: (h) =>
                                h.configure({
                                    settings: h.Settings()(
                                        "configured",
                                        h.Schema.Struct({
                                            key: h.Schema.String,
                                        })
                                    ),
                                    make: ({ key }) =>
                                        h.plugin({
                                            models: [
                                                { ...endpoint, apiKey: key },
                                            ],
                                        }),
                                }),
                        },
                    ],
                    reserved: new Set(),
                    settings: { configured: { key: "resolved-env-key" } },
                });

                expect(plugins[0]?.models?.[0]).toMatchObject({
                    apiKey: "resolved-env-key",
                });
                expect(plugins.map(partsLine)).toEqual([
                    "configured: models private",
                ]);
            })
    );

    it.effect("rejects duplicate model names across plugins", () =>
        Effect.gen(function* () {
            const error = yield* loadPlugins({
                files: [],
                bundled: ["one", "two"].map((name) => ({
                    name,
                    plugin: () => definePlugin({ models: [endpoint] }),
                })),
            }).pipe(Effect.flip);

            expect(error.message).toContain(
                'adds the model "private", which is there already'
            );
        })
    );
});
