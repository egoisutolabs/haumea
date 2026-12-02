// Settings decode before construction, while listing needs no secrets or clients.
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { decodeConfig, HaumeaConfig } from "../../src/app/config.ts";
import { API as h, type PluginParts } from "../../src/plugin.ts";
import { partsLine } from "../../src/plugins/loaded.ts";
import {
    configuredPlugins,
    loadPlugins,
    Plugins,
} from "../../src/plugins/load.ts";
import type { PluginSettings } from "../../src/plugins/settings.ts";
import { callTool, loadPlugin, run } from "../../src/testing.ts";

const make = vi.fn(({ secret }: { secret: string }) => ({ notes: secret }));

/** The settings class of `rota` for a Schema. */
const rotaSettings = <S>(schema: Schema.Codec<S, Schema.Json>) =>
    h.Settings()("rota", schema);

const recipe = {
    settings: rotaSettings(Schema.Struct({ secret: Schema.String })),
    make,
};

const plugin = () => h.configure(recipe);

const fromParts = (make: () => PluginParts) => () =>
    h.configure({ settings: rotaSettings(h.anySettings), make });

const startup = async (pluginSettings?: PluginSettings) => {
    const config = await Effect.runPromise(
        decodeConfig(
            JSON.stringify({
                models: { url: "u", apiKey: "k", worker: "w", assessor: "a" },
                sources: {},
                policy: { mode: "observe", rules: [], tools: [], sources: {} },
                pluginSettings,
            }),
            { TOKEN: "resolved" }
        )
    );

    return configuredPlugins([{ name: "file", plugin }]).pipe(
        Layer.provide(Layer.succeed(HaumeaConfig, config))
    );
};

describe("plugin settings", () => {
    it("resolves env references before startup builds the named entry once", async () => {
        make.mockClear();
        const layer = await startup({ rota: { secret: "env:TOKEN" } });

        const plugins = await Effect.runPromise(
            Plugins.pipe(Effect.provide(layer))
        );

        // The plugin gets the value; a text for the agents that repeats it does not carry it to the prompt.
        expect(plugins[0]?.notes).toBe("[redacted:env:TOKEN]");
        expect(make).toHaveBeenCalledExactlyOnceWith({ secret: "resolved" });
    });
    it("lists without settings or construction through the three argument call", async () => {
        make.mockClear();

        const [listed] = await Effect.runPromise(
            loadPlugins({
                files: [],
                bundled: [{ name: "file", plugin }],
                reserved: new Set(),
            })
        );

        expect(listed && partsLine(listed)).toBe("rota: parts need settings");
        expect(make).not.toHaveBeenCalled();
    });
    it.each([
        {},
        { rota: {} },
        { rota: { secret: 3 } },
        { rota: { secret: "s", typo: true } },
    ])("refuses invalid settings before make: %j", async (settings) => {
        make.mockClear();
        // The mistake is told as every config mistake: the place in the config, and whose setting it is.
        await expect(run(loadPlugin(plugin, { settings }))).rejects.toThrow(
            /`pluginSettings\.rota\.(secret|typo)` /
        );
        expect(make).not.toHaveBeenCalled();
    });
    it("names the plugin and missing field without pluginSettings", async () => {
        const layer = await startup();

        await expect(
            Effect.runPromise(Plugins.pipe(Effect.provide(layer)))
        ).rejects.toThrow(
            "`pluginSettings.rota.secret` is missing: the plugin rota needs it."
        );
        await expect(run(loadPlugin(plugin))).rejects.toThrow(/rota.*secret/s);
    });
    it("accepts absent settings when the schema allows an empty entry", async () => {
        const settings = Schema.Struct({
            secret: Schema.optionalKey(Schema.String),
        });

        const loaded = await run(
            loadPlugin(() =>
                h.configure({
                    settings: rotaSettings(settings),
                    make: (s) => ({ notes: s.secret ?? "default" }),
                })
            )
        );

        expect(loaded.notes).toBe("default");
    });
    it("gives decoded settings to a tool without a Source", async () => {
        const settings = Schema.Struct({ count: Schema.NumberFromString });

        const make = ({ count }: { count: number }) => ({
            tools: [
                h.tool({
                    name: "count",
                    description: "Count",
                    parameters: h.anySettings,
                    run: () => Effect.succeed(String(count + 1)),
                }),
            ],
        });

        const loaded = await run(
            loadPlugin(
                () => h.configure({ settings: rotaSettings(settings), make }),
                { settings: { rota: { count: "4" } } }
            )
        );

        expect((await run(callTool(loaded, "count", {}))).text).toBe("5");
    });
    it("names a construction that throws", async () => {
        await expect(
            run(
                loadPlugin(
                    fromParts(() => {
                        throw new Error("broken");
                    })
                )
            )
        ).rejects.toThrow("broken");
    });
    it("refuses nested excess fields", async () => {
        const settings = Schema.Struct({
            client: Schema.Struct({ token: Schema.String }),
        });

        await expect(
            run(
                loadPlugin(
                    () =>
                        h.configure({
                            settings: rotaSettings(settings),
                            make: () => ({}),
                        }),
                    {
                        settings: {
                            rota: { client: { token: "s", extra: true } },
                        },
                    }
                )
            )
        ).rejects.toThrow("extra");
    });
});
