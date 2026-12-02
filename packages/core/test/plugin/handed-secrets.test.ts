// Owns the rule of who was handed which secret: a plugin's texts are redacted for the env values that the config
// gives to that plugin, and for no env value that the config gives to another party.
import { Effect, Layer } from "effect";
import { expect, it } from "vitest";
import { API } from "../../src/plugins/api.ts";
import { decodeConfig, HaumeaConfig } from "../../src/app/config.ts";
import { envReferences, referencesUnder } from "../../src/app/config/env.ts";
import {
    configuredPlugins,
    loadPlugins,
    Plugins,
} from "../../src/plugins/load.ts";
import { commandRedactorOf } from "../../src/plugins/redact/registry.ts";
import { handedBy } from "../../src/plugins/redact/handed.ts";
import type { Plugin } from "../../src/plugins/api.ts";

const env = {
    MODEL_KEY: "MODEL_SECRET_456",
    ROTA_TOKEN: "rota-token-1",
    DESK_TOKEN: "desk-token-2",
    PAGER_SECRET: "pager-secret-3",
    MAIL_SECRET: "mail-secret-4",
    DD_API_KEY: "dd-api-key-5",
};

const every = Object.values(env).join(" ");

const config = await Effect.runPromise(
    decodeConfig(
        JSON.stringify({
            models: {
                url: "u",
                apiKey: "env:MODEL_KEY",
                worker: "w",
                assessor: "a",
            },
            sources: {
                oncall: {
                    kind: "pager",
                    settings: { secret: "env:PAGER_SECRET" },
                },
                inbox: {
                    kind: "mail",
                    settings: { secret: "env:MAIL_SECRET" },
                },
            },
            policy: { mode: "observe", rules: [], tools: [], sources: {} },
            pluginSettings: {
                rota: { token: "env:ROTA_TOKEN", team: "payments" },
                desk: { token: "env:DESK_TOKEN" },
            },
            mcp: [
                {
                    name: "datadog",
                    url: "https://dd.example",
                    headers: { k: "env:DD_API_KEY" },
                },
            ],
        }),
        env
    )
);

/** A plugin that says every secret of the setup in each of its texts. `rota` also provides the kind `pager`. */
const saying =
    (name: string, kinds: ReadonlyArray<string>): Plugin =>
    (h) =>
        h.configure({
            settings: h.Settings()(name, h.anySettings),
            make: () => ({
                notes: every,
                sources: kinds.map((kind) =>
                    h.source({
                        kind,
                        description: every,
                        settings: h.anySettings,
                        send: () => Effect.sync(() => {}),
                    })
                ),
                tools: [
                    h.tool({
                        name: `${name}_say`,
                        description: every,
                        parameters: h.anySettings,
                        run: () => Effect.succeed(every),
                    }),
                ],
                commands: [
                    h.command({
                        name: `${name}-say`,
                        description: "Say",
                        run: () =>
                            Effect.flatMap(API.CurrentCommand, (command) =>
                                command.say(every)
                            ),
                    }),
                ],
            }),
        });

const loaded = await Effect.runPromise(
    Plugins.pipe(
        Effect.provide(
            configuredPlugins([
                { name: "rota", plugin: saying("rota", ["pager"]) },
                { name: "desk", plugin: saying("desk", []) },
            ]).pipe(Layer.provide(Layer.succeed(HaumeaConfig, config)))
        )
    )
);

const ROTA =
    "MODEL_SECRET_456 [redacted:env:ROTA_TOKEN] desk-token-2 [redacted:env:PAGER_SECRET] mail-secret-4 dd-api-key-5";

it("redacts a plugin's texts for its own settings and the settings of the Sources of its kinds only", async () => {
    const [rota, desk] = loaded;

    const output = await Effect.runPromise(
        rota!.tools[0]!.run({}, { id: "c" })
    );

    expect(output.text).toBe(ROTA);
    expect(rota!.tools[0]!.description).toBe(ROTA);
    expect(rota!.notes).toBe(ROTA);
    expect(rota!.sources[0]!.description).toBe(ROTA);
    expect(
        (await Effect.runPromise(desk!.tools[0]!.run({}, { id: "c" }))).text
    ).toBe(
        "MODEL_SECRET_456 rota-token-1 [redacted:env:DESK_TOKEN] pager-secret-3 mail-secret-4 dd-api-key-5"
    );
});

it("names what the config hands to each party by the place of the setting", () => {
    const handed = handedBy(envReferences(config), config.sources);

    const names = (found: ReadonlyArray<{ name: string }>) =>
        found.map((entry) => entry.name);

    expect(names(handed.plugin("rota", ["pager"]))).toEqual([
        "ROTA_TOKEN",
        "PAGER_SECRET",
    ]);
    expect(names(handed.plugin("rota", []))).toEqual(["ROTA_TOKEN"]);
    expect(handed.plugin("nobody", [])).toEqual([]);
    expect(names(referencesUnder(envReferences(config), ["mcp", "0"]))).toEqual(
        ["DD_API_KEY"]
    );
});

it("redacts what a command says for the stored secrets too, and the plugin's other texts for its own only", async () => {
    const [rota] = await Effect.runPromise(
        loadPlugins({
            files: [],
            bundled: [{ name: "rota", plugin: saying("rota", ["pager"]) }],
            reserved: new Set(),
            settings: config.pluginSettings ?? {},
            handed: handedBy(envReferences(config), config.sources, [
                { name: "MAIL_SECRET", value: env.MAIL_SECRET },
            ]),
        })
    );

    const lines: Array<string> = [];

    await Effect.runPromise(
        rota!.commands[0]!.run([], {
            say: (text) => void lines.push(text),
            env: {},
            secrets: {},
            cwd: ".",
            config: "setup.json",
            settings: () => undefined,
        })
    );

    const SAID = ROTA.replace("mail-secret-4", "[redacted:env:MAIL_SECRET]");

    expect(lines).toEqual([SAID]);
    expect(commandRedactorOf(rota!)(every)).toBe(SAID);
    expect(
        (await Effect.runPromise(rota!.tools[0]!.run({}, { id: "c" }))).text
    ).toBe(ROTA);
});
