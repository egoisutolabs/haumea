// Tests of a configured plugin's settings Schema as the host holds it: the JSON Schema on the loaded plugin, the
// list of the settings it knows, and the mistakes of a `pluginSettings` entry in the words of every config mistake.
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { decodeConfig } from "../../src/app/config.ts";
import {
    knownSettings,
    pluginSettingsMistakes,
} from "../../src/app/config/settings.ts";
import type { Plugin } from "../../src/plugins/api.ts";
import { loadPlugins } from "../../src/plugins/load.ts";
import { simpleSource } from "../../src/plugins/simple-source.ts";

const pager: Plugin = (haumea) =>
    haumea.configure({
        settings: haumea.Settings()(
            "pager",
            haumea.Schema.Struct({
                url: haumea.Schema.String,
                token: haumea.Schema.String,
                region: haumea.Schema.optionalKey(
                    haumea.Schema.Literals(["eu", "us"])
                ),
                retry: haumea.Schema.optionalKey(
                    haumea.Schema.Struct({
                        limit: haumea.Schema.Number.check(
                            haumea.Schema.isGreaterThanOrEqualTo(1)
                        ),
                    })
                ),
            })
        ),
        make: () => haumea.plugin({}),
    });

const relay: Plugin = () =>
    simpleSource({
        kind: "relay",
        description: "A relay.",
        settings: Schema.Struct({ secret: Schema.String }),
        secret: (settings) => settings.secret,
    });

const bundled = [
    { name: "relay", plugin: relay },
    { name: "pager", plugin: pager },
];

it("carries the settings Schema of a configured plugin as JSON Schema, listed or built", async () => {
    const [, listed] = await Effect.runPromise(
        loadPlugins({ files: [], bundled })
    );

    const [plain, built] = await Effect.runPromise(
        loadPlugins({
            files: [],
            bundled,
            settings: { pager: { url: "https://p", token: "t" } },
        })
    );

    expect(plain?.settingsSchema).toBeUndefined();
    expect(listed?.settingsSchema).toMatchObject({
        type: "object",
        required: ["url", "token"],
    });
    expect(built?.settingsSchema).toEqual(listed?.settingsSchema);
});

it("lists every setting the Schema knows with its type, whether it is required and whether it is set", async () => {
    const [, listed] = await Effect.runPromise(
        loadPlugins({ files: [], bundled })
    );

    expect(
        knownSettings(listed?.settingsSchema ?? {}, {
            url: "https://p",
            retry: {},
        })
    ).toEqual([
        { key: "url", type: "a text", required: true, set: true },
        { key: "token", type: "a text", required: true, set: false },
        {
            key: "region",
            type: 'one of "eu", "us"',
            required: false,
            set: false,
        },
        { key: "retry", type: "an object", required: false, set: true },
        // Inside an optional setting, nothing is required of a setup that leaves it out.
        { key: "retry.limit", type: "a number", required: false, set: false },
    ]);
});

it("stops the load with the config-mistake list, which holds the mistakes of the Source settings too", async () => {
    const failure = await Effect.runPromise(
        Effect.flip(
            loadPlugins({
                files: [],
                bundled,
                settings: {
                    pager: {
                        ur: "https://p",
                        token: "hunter2-value",
                        region: "asia",
                        retry: { limit: 0 },
                    },
                },
                sources: { ci: { kind: "relay", settings: { secrt: "x" } } },
            })
        )
    );

    expect(failure.message).toBe(
        [
            // A needed key that is misspelt is one mistake, not an unknown key and a missing one.
            "The config has 4 mistakes:",
            "  `sources.ci.settings.secrt` is not a setting of a relay Source. Did you mean `secret`, which is needed and missing? Its settings are: secret.",
            "  `pluginSettings.pager.ur` is not a setting of the plugin pager. Did you mean `url`, which is needed and missing? Its settings are: url, token, region, retry.",
            '  `pluginSettings.pager.region` must be one of "eu", "us", and it is a text.',
            // What only the Schema's own check finds is in the list too, with its place.
            "  `pluginSettings.pager.retry.limit` is not valid: expected a value greater than or equal to 1.",
        ].join("\n")
    );
    expect(failure.message).not.toContain("did not load");
    expect(failure.message).not.toContain("hunter2-value");
});

it("reads the pluginSettings of a config against the plugins' schemas without building a plugin", async () => {
    const plugins = await Effect.runPromise(
        loadPlugins({ files: [], bundled })
    );

    expect(
        pluginSettingsMistakes({ pager: { url: 3, token: "t" } }, plugins)
    ).toEqual([
        "`pluginSettings.pager.url` must be a text, and it is the number 3.",
    ]);
    // A plugin with required settings and no entry at all.
    expect(pluginSettingsMistakes(undefined, plugins)).toEqual([
        "`pluginSettings.pager.url` is missing: the plugin pager needs it.",
        "`pluginSettings.pager.token` is missing: the plugin pager needs it.",
    ]);
});

it("puts them into the one list of the config's mistakes when the plugins are given, before any plugin is built", async () => {
    const plugins = await Effect.runPromise(
        loadPlugins({ files: [], bundled })
    );

    const text = JSON.stringify({
        modles: {},
        models: { url: "u", apiKey: "k", worker: "w", assessor: "a" },
        sources: { ci: { kind: "relay", settings: { secrt: "x" } } },
        pluginSettings: { pager: { url: "https://p", tokn: "hunter2-value" } },
        policy: { mode: "off", rules: [], sources: {}, tools: [] },
    });

    const failure = await Effect.runPromise(
        Effect.flip(
            decodeConfig(
                text,
                {},
                [],
                "haumea.json",
                plugins.flatMap((plugin) => plugin.sources),
                plugins
            )
        )
    );

    const [head, first, ...rest] = failure.message.split("\n");

    expect(first).toContain("`modles` is not a key of the config.");
    expect([head, ...rest].join("\n")).toBe(
        [
            "haumea.json has 3 mistakes:",
            "  `sources.ci.settings.secrt` is not a setting of a relay Source. Did you mean `secret`, which is needed and missing? Its settings are: secret.",
            "  `pluginSettings.pager.tokn` is not a setting of the plugin pager. Did you mean `token`, which is needed and missing? Its settings are: url, token, region, retry.",
        ].join("\n")
    );
    expect(failure.message).not.toContain("hunter2-value");
});
