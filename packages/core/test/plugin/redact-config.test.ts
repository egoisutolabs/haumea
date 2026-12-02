// Owns config provenance and load-time diagnostic regression tests.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, Schema } from "effect";
import { expect, it } from "vitest";
import { HaumeaConfig, readConfig } from "../../src/app/config.ts";
import { configuredPlugins, Plugins } from "../../src/plugins/load.ts";
import { loadPlugin, run } from "../../src/testing.ts";

it("keeps a plain setting readable in a throw while making configured parts: it is not a secret", async () => {
    const secret = "payments-team";

    await expect(
        run(
            loadPlugin(
                (h) =>
                    h.configure({
                        settings: h.Settings()("private", h.anySettings),
                        make: () => {
                            throw new Error(secret);
                        },
                    }),
                { settings: { private: { token: secret } } }
            )
        )
    ).rejects.toThrow(secret);
});

it.each([
    ["a promise", () => Promise.resolve({})],
    ["an Effect", () => Effect.succeed({})],
] as const)(
    "refuses a `make` that answers %s, and says where the work belongs",
    async (what, make) => {
        await expect(
            run(
                loadPlugin(
                    (h) =>
                        h.configure({
                            settings: h.Settings()("private", h.anySettings),
                            // SAFETY: a plugin in JavaScript can answer what the type refuses.
                            make: make as never,
                        }),
                    { settings: { private: {} } }
                )
            )
        ).rejects.toThrow(
            `\`make\` of the plugin private answered ${what}. It must answer the parts themselves`
        );
    }
);

it("keeps a rejected settings value private while naming its field", async () => {
    const loading = run(
        loadPlugin(
            (h) =>
                h.configure({
                    settings: h.Settings()(
                        "private",
                        Schema.Struct({ token: Schema.Literal("expected") })
                    ),
                    make: () => ({}),
                }),
            { settings: { private: { token: "private-secret" } } }
        )
    );

    await expect(loading).rejects.toThrow(
        '`pluginSettings.private.token` must be "expected", and it is a text.'
    );
    await expect(loading).rejects.not.toThrow("private-secret");
});

it.each([
    ["first-private", "second-private"],
    ["abc12", "xy89"],
])(
    "retains optional env provenance for %s through config path resolution and keeps configs isolated",
    async (first, second) => {
        const directory = mkdtempSync(join(tmpdir(), "plugin-redact-"));

        try {
            writeFileSync(
                join(directory, "haumea.json"),
                JSON.stringify({
                    models: {
                        url: "u",
                        apiKey: "plain-key",
                        worker: "w",
                        assessor: "a",
                    },
                    sources: {},
                    policy: {
                        mode: "observe",
                        rules: [],
                        tools: [],
                        sources: {},
                    },
                    pluginSettings: { bad: { token: "env?:TOKEN" } },
                })
            );

            const configs = await Promise.all(
                [first, second].map((TOKEN) =>
                    Effect.runPromise(
                        readConfig({ HAUMEA_HOME: directory, TOKEN }, directory)
                    )
                )
            );

            for (const config of configs) {
                const failure = Plugins.pipe(
                    Effect.provide(
                        configuredPlugins([
                            {
                                name: "bad",
                                plugin: (h) =>
                                    h.configure({
                                        settings: h.Settings()(
                                            "bad",
                                            h.anySettings
                                        ),
                                        make: () => {
                                            throw new Error(
                                                `${first} ${second} unreferenced-private`
                                            );
                                        },
                                    }),
                            },
                        ]).pipe(
                            Layer.provide(Layer.succeed(HaumeaConfig, config))
                        )
                    ),
                    Effect.flip
                );

                const error = await Effect.runPromise(failure);
                expect(error.message).toContain("[redacted:env:TOKEN]");
                const own = String(config.pluginSettings?.["bad"]?.["token"]);
                expect(error.message).not.toContain(own);
                expect(error.message).toContain(own === first ? second : first);
                expect(error.message).toContain("unreferenced-private");
            }
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    }
);
