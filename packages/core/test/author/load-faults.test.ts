// One run tells every fault of every plugin: the parts of each one, the names, the limits, and what the plugins
// cannot do together. The start still stops. A settings entry is checked without building the plugin, and loading
// again answers the new set or the faults as a value.
import { Effect } from "effect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
    type PluginError,
    loadPlugins,
    reloadPlugins,
} from "../../src/plugins/load.ts";
import { unconfiguredFiles } from "../../src/plugins/trust/runtime.ts";
import {
    loadPlugin,
    loadPluginSet,
    type Plugin,
    run,
} from "../../src/testing.ts";

// SAFETY: a plain JavaScript plugin can write parts and definitions that no type allows. The tests give such
// values to the loader on purpose, through this one function.
const untyped = <Value>(value: Value) => value as never;

const failure = (
    plugins: ReadonlyArray<Plugin>,
    names: ReadonlyArray<string>
) =>
    Effect.runPromise(
        Effect.flip(
            loadPlugins({
                files: [],
                bundled: plugins.map((plugin, index) => ({
                    name: names[index] ?? `p${index}`,
                    plugin,
                })),
                reserved: new Set(["help"]),
                settings: {},
            })
        )
    );

it("tells every fault of one plugin's parts, each with its place", async () => {
    const error: PluginError = await failure(
        [
            (haumea) =>
                haumea.plugin(
                    untyped({
                        name: "many",
                        tool: [],
                        comands: [],
                        hooks: haumea.hooks(
                            untyped({ onToolCall: () => undefined })
                        ),
                        tools: [
                            haumea.tool(
                                untyped({
                                    name: "greet",
                                    parameters: haumea.args({}),
                                    run: () => Effect.succeed("hi"),
                                })
                            ),
                            haumea.tool(
                                untyped({
                                    description: "No name.",
                                    parameters: haumea.args({}),
                                    run: () => Effect.succeed("x"),
                                })
                            ),
                            haumea.tool({
                                name: "wait",
                                description: "Wait.",
                                parameters: haumea.args({}),
                                run: () => Effect.succeed("x"),
                                timeoutSeconds: -1,
                            }),
                        ],
                    })
                ),
        ],
        ["many"]
    );

    expect(error.faults).toEqual([
        "The plugin many did not load: the parts of `haumea.plugin({ ... })` cannot be used: `tool` is not a part of a plugin. The parts are: name, notes, skills, api, layer, start, status, panels, sources, tools, hooks, commands, models, agents.",
        "The plugin many did not load: the parts of `haumea.plugin({ ... })` cannot be used: `comands` is not a part of a plugin. The parts are: name, notes, skills, api, layer, start, status, panels, sources, tools, hooks, commands, models, agents.",
        "The plugin many did not load: the parts of `haumea.plugin({ ... })` cannot be used: `hooks.onToolCall` is not a hook. The hooks are: toolCall, toolResult, activity.",
        "The plugin many did not load: the tool greet needs the text `description`: what the model reads to decide when to call it",
        'The plugin many did not load: the parts of `haumea.plugin({ ... })` cannot be used: `tools[1]` has no `name`. Give it one, such as name: "team_ping".',
        "The plugin many did not load: the tool wait needs a positive finite timeoutSeconds",
    ]);
    expect(error.message).toMatch(
        /^6 problems stop the plugins from loading:\n1\. The plugin many did not load: .*\n2\. /
    );
    expect(error.message.split("\n")).toHaveLength(7);
});

it("tells the faults of several plugins and the conflicts between the ones that loaded, in one run", async () => {
    const error = await failure(
        [
            () => {
                throw new Error("factory failed");
            },
            (haumea) =>
                haumea.plugin({
                    name: "a",
                    tools: [
                        haumea.tool({
                            name: "greet",
                            description: "Greet.",
                            parameters: haumea.args({}),
                            run: () => Effect.succeed("a"),
                        }),
                        haumea.tool({
                            name: "Bad_tool",
                            description: "Bad.",
                            parameters: haumea.args({}),
                            run: () => Effect.succeed("a"),
                        }),
                    ],
                    commands: [
                        haumea.command({
                            name: "help",
                            description: "Help.",
                            run: () => Effect.void,
                        }),
                    ],
                }),
            (haumea) =>
                haumea.plugin({
                    name: "b",
                    notes: "x".repeat(2001),
                    panels: [
                        {
                            id: "p",
                            title: "P",
                            render: () => Effect.sync(() => []),
                        },
                        {
                            id: "p",
                            title: "P again",
                            render: () => Effect.sync(() => []),
                        },
                    ],
                }),
            (haumea) =>
                haumea.plugin({
                    name: "c",
                    tools: [
                        haumea.tool({
                            name: "greet",
                            description: "Greet too.",
                            parameters: haumea.args({}),
                            run: () => Effect.succeed("c"),
                        }),
                    ],
                }),
        ],
        ["first", "second", "third", "fourth"]
    );

    expect(error.faults).toEqual([
        "The plugin first did not load: factory failed",
        "The plugin third did not load: The notes of the plugin b have 2001 characters; the limit is 2000. Shorten them.",
        'The plugin third did not load: Panel id "p" is repeated.',
        'The plugin a: the tool name "Bad_tool" must be lower case letters, digits and "_", start with a letter, and have at most 63 characters.',
        'The plugin a adds the command "help", which is there already.',
        'The plugin c adds the tool "greet", which is there already.',
    ]);
});

it("keeps one fault as its own sentence, with no number", async () => {
    const error = await failure(
        [(haumea) => haumea.plugin(untyped({ tols: [] }))],
        ["one"]
    );

    expect(error.faults).toHaveLength(1);
    expect(error.message).toBe(error.faults?.[0]);
    expect(error.message).toMatch(/^The plugin one did not load: /);
});

const configured: Plugin = (haumea) =>
    haumea.configure({
        settings: haumea.Settings()(
            "incidents",
            haumea.args({
                token: "string",
                limit: { type: "integer", min: 1, default: 20 },
                region: ["eu", "us"],
            })
        ),
        make: () => {
            throw new Error("make must not run for a settings check");
        },
    });

it("answers every fault of one settings entry without building the plugin, for a command that writes settings", async () => {
    // A listing load builds nothing: it is how `haumea plugin list` loads.
    const [listed] = await Effect.runPromise(
        loadPlugins({
            files: [],
            bundled: [{ name: "incidents", plugin: configured }],
        })
    );

    expect(listed?.settingsPending).toBe(true);
    expect(listed?.settingsFaults?.({ token: "t", region: "eu" })).toEqual([]);
    expect(
        listed?.settingsFaults?.({ limit: 0, region: "asia", colour: "red" })
    ).toEqual([
        "`colour` is not a setting of this plugin. The settings are: token, limit, region.",
        "`token` is missing.",
        "`limit` is not valid: expected a value greater than or equal to 1.",
        '`region` is not valid: expected "eu" | "us".',
    ]);

    // The start tells them all too.
    await expect(
        run(
            loadPlugin(configured, {
                settings: { incidents: { limit: 0, region: "asia" } },
            })
        )
    ).rejects.toThrow(
        [
            "The config has 3 mistakes:",
            '  `pluginSettings.incidents.region` must be one of "eu", "us", and it is a text.',
            "  `pluginSettings.incidents.token` is missing: the plugin incidents needs it.",
            "  `pluginSettings.incidents.limit` is not valid: expected a value greater than or equal to 1.",
        ].join("\n")
    );
});

it("loads the plugins again as a value: the new set, or every fault, and the first set is not touched", async () => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-reload-"));
    const good = join(dir, "good.mjs");
    const bad = join(dir, "bad.mjs");

    writeFileSync(
        good,
        'export default (haumea) => haumea.plugin({ name: "good", notes: "v1" });'
    );
    writeFileSync(
        bad,
        'export default (haumea) => haumea.plugin({ name: "bad", tols: [], comands: [] });'
    );

    const running = await run(loadPluginSet([good]));

    const loaded = await Effect.runPromise(
        reloadPlugins({ files: unconfiguredFiles([good]), settings: {} })
    );

    expect(loaded).toMatchObject({
        _tag: "Loaded",
        plugins: [{ name: "good", notes: "v1" }],
    });

    const failed = await Effect.runPromise(
        reloadPlugins({ files: unconfiguredFiles([good, bad]), settings: {} })
    );

    expect(failed._tag).toBe("Failed");
    expect(failed._tag === "Failed" && failed.faults).toHaveLength(2);
    expect(running.map((plugin) => plugin.notes)).toEqual(["v1"]);
});
