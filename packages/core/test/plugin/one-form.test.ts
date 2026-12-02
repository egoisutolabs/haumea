// A plugin is written in one form: every function of a part returns an Effect. A plugin written for the plain
// form that haumea had until 2026-12-01 is refused when it loads, where the shape can be known without calling
// the function, and at the first run otherwise. Each refusal is one sentence that says what to write.
import { Context, Effect, Layer, Schema } from "effect";
import { expect, it } from "vitest";
import { API, type Api } from "../../src/plugin.ts";
import {
    callTool,
    checkToolCall,
    loadPlugin,
    readNotes,
    run,
    runCommand,
    startPlugin,
} from "../../src/testing.ts";

// SAFETY: the plugins of this file are written as a JavaScript author writes them, for the plain form that
// haumea had: against the types. The tests give such values to the loader on purpose, through this one function.
const untyped = <Value>(value: Value) => value as never;

/** A function of a part as the plain form had it: any function. */
type Plain = (
    ...args: ReadonlyArray<never>
) => string | undefined | PromiseLike<string | undefined> | object;

/** The message of a plugin that does not load. */
const refusal = <Answer>(plugin: (haumea: Api) => Answer) =>
    run(Effect.flip(loadPlugin(untyped(plugin)))).then(
        (error) => error.message
    );

const tool = (
    haumea: Api,
    runOf: Plain,
    more: Readonly<Record<string, string | Plain>> = {}
): never =>
    untyped(
        haumea.tool(
            untyped({
                name: "greet",
                description: "Greet.",
                parameters: Schema.Struct({}),
                run: runOf,
                ...more,
            })
        )
    );

it("refuses at load an async function, with what to write in its place", async () => {
    expect(
        await refusal((haumea) =>
            haumea.plugin({ tools: [tool(haumea, async () => "hello")] })
        )
    ).toBe(
        "The plugin test-plugin did not load: `run` of the tool greet is an `async` function, which answers a promise. Every function of a plugin returns an Effect: write it without `async`. Write Effect.succeed(value) for a value, Effect.promise(() => promise) for a promise that cannot fail, and Effect.tryPromise(() => promise) for one that can."
    );

    for (const [part, parts] of [
        [
            "`reconcile` of the tool greet",
            (haumea: Api) => ({
                tools: [
                    tool(haumea, () => Effect.succeed("x"), {
                        reconcile: async () => "done",
                    }),
                ],
            }),
        ],
        [
            "The hook `toolCall`",
            (haumea: Api) => ({
                hooks: haumea.hooks(
                    untyped({
                        toolCall: async () => undefined,
                    })
                ),
            }),
        ],
        [
            "`run` of the command hello",
            (haumea: Api) => ({
                commands: [
                    haumea.command(
                        untyped({
                            name: "hello",
                            description: "Hello.",
                            run: async () => undefined,
                        })
                    ),
                ],
            }),
        ],
        [
            "`generate` of the model rules",
            (haumea: Api) => ({
                models: [
                    haumea.model(
                        untyped({
                            name: "rules",
                            generate: async () => ({ text: "x" }),
                        })
                    ),
                ],
            }),
        ],
        [
            "`receive` of the Source kind pager",
            (haumea: Api) => ({
                sources: [
                    haumea.source(
                        untyped({
                            kind: "pager",
                            description: "A pager.",
                            settings: haumea.anySettings,
                            secret: () => "s",
                            receive: async () => undefined,
                        })
                    ),
                ],
            }),
        ],
        ["The function `notes`", () => ({ notes: async () => "a note" })],
        ["The function `status`", () => ({ status: async () => [] })],
        [
            "`render` of the panel queue",
            () => ({
                panels: [{ id: "queue", title: "Q", render: async () => [] }],
            }),
        ],
        [
            "`text` of the skill runbook",
            () => ({
                skills: [
                    {
                        name: "runbook",
                        description: "A runbook.",
                        text: async () => "steps",
                    },
                ],
            }),
        ],
    ] as const)
        expect(
            await refusal((haumea) => haumea.plugin(untyped(parts(haumea))))
        ).toContain(`${part} is an \`async\` function`);
});

it("refuses at load the old second parameter of a tool and of a command, and names the service that took its place", async () => {
    expect(
        await refusal((haumea) =>
            haumea.plugin({
                tools: [
                    tool(
                        haumea,
                        (
                            _args: Readonly<Record<string, string>>,
                            call: { id: string }
                        ) => Effect.succeed(call.id)
                    ),
                ],
            })
        )
    ).toContain(
        "`run` of the tool greet takes 2 parameters and gets 1. The second parameter `call` is gone: the call is the service ToolCall (`const call = yield* haumea.ToolCall`), the Ticket is CurrentTicket, and the host interrupts the Effect in place of `call.signal`."
    );
    expect(
        await refusal((haumea) =>
            haumea.plugin({
                commands: [
                    untyped(
                        haumea.command(
                            untyped({
                                name: "hello",
                                description: "Hello.",
                                run: (
                                    _words: ReadonlyArray<string>,
                                    context: { readonly cwd: string }
                                ) => Effect.succeed(context),
                            })
                        )
                    ),
                ],
            })
        )
    ).toContain(
        "The second parameter `context` is gone: it is the service CurrentCommand"
    );
});

it("refuses at load a `start` that returns a stop, the names that are gone, and a part that no constructor made", async () => {
    expect(
        await refusal((haumea) =>
            haumea.plugin(untyped({ start: () => () => undefined }))
        )
    ).toContain(
        "`start` is a function. It is an Effect now, run in the plugin's scope when serving starts: `start: Effect.acquireRelease(open, close)`."
    );

    // A plugin written for the old object reads names that the type no longer has.
    const old = (haumea: Api): Readonly<Record<string, Api | undefined>> =>
        untyped(haumea);

    expect(
        await refusal((haumea) =>
            // The form of the day before the plain form was removed.
            (old(haumea)["effect"] ?? haumea).plugin({})
        )
    ).toContain(
        "`haumea.effect` is gone: its constructors are the only ones now. Write `haumea.plugin`, `haumea.tool`"
    );
    expect(
        await refusal((haumea) => {
            void old(haumea)["store"];

            return haumea.plugin({});
        })
    ).toContain(
        "`haumea.store` is gone: a plugin's stores are the service PluginData."
    );
    expect(
        await refusal((haumea) =>
            haumea.configure(
                untyped({
                    name: "rota",
                    settings: Schema.Struct({}),
                    make: () => ({}),
                })
            )
        )
    ).toContain(
        "`haumea.configure({ name, settings, make })` changed: the name and the Schema of the settings are one service class now."
    );
    expect(
        await refusal((haumea) =>
            haumea.plugin(
                untyped({
                    tools: [
                        {
                            name: "greet",
                            description: "Greet.",
                            run: () => "hi",
                        },
                    ],
                    hooks: { toolCall: () => undefined },
                })
            )
        )
    ).toBe(
        [
            "2 problems stop the plugins from loading:",
            "1. The plugin test-plugin did not load: `tools[0]` was not made with `haumea.tool({ ... })`. Wrap the object in it: the functions of a part return Effects, and the constructor binds them to the plugin.",
            '2. The plugin test-plugin did not load: `hooks` was not made with `haumea.hooks({ ... })`. Wrap the object in it: each hook returns an Effect, such as `toolCall: (event) => Effect.succeed({ deny: "why" })`.',
        ].join("\n")
    );
    expect(await refusal(async (haumea) => haumea.plugin({}))).toContain(
        "its default export answered a promise. It must answer the parts themselves"
    );
    expect(
        await refusal(() => ({ _tag: "haumea/Plugin", tools: [] }))
    ).toContain("its parts were not made with `haumea.plugin({ ... })`");
});

it("refuses at the first run a function that answers a plain value or a promise, and fails closed", async () => {
    const plugin = await run(
        loadPlugin((haumea) =>
            haumea.plugin({
                name: "plain",
                tools: [
                    tool(haumea, () => "hello"),
                    // A promise from a function that is not `async` cannot be known before it is called.
                    tool(haumea, () => Promise.resolve("hello"), {
                        name: "greet_later",
                    }),
                ],
                hooks: haumea.hooks(
                    untyped({
                        toolCall: () => undefined,
                    })
                ),
                commands: [
                    untyped(
                        haumea.command(
                            untyped({
                                name: "plain",
                                description: "Plain.",
                                run: () => undefined,
                            })
                        )
                    ),
                ],
                notes: untyped(() => "a note"),
            })
        )
    );

    // The call ran a function of the plugin: nobody knows what it did, so its outcome is unknown.
    expect(await run(callTool(plugin, "greet", {}))).toEqual({
        text: "greet cannot run as it is written; its outcome is unknown. `run` of the tool greet answered a string, not an Effect. Every function of a plugin returns an Effect. Write Effect.succeed(value) for a value, Effect.promise(() => promise) for a promise that cannot fail, and Effect.tryPromise(() => promise) for one that can.",
        isError: true,
        terminate: false,
        unknownOutcome: true,
    });
    expect((await run(callTool(plugin, "greet_later", {}))).text).toContain(
        "`run` of the tool greet_later answered a promise, not an Effect."
    );
    // A hook that is no check refuses the call.
    expect(
        await run(
            checkToolCall(plugin, {
                ticket: { id: "t", title: "T" },
                call: { id: "c", tool: "greet", args: {} },
                tier: "auto",
            })
        )
    ).toEqual({
        deny: "A check of the plugin plain failed, so greet does not run. Report blocked and say so.",
    });
    await expect(run(runCommand(plugin, "plain"))).rejects.toThrow(
        "`run` of the command plain answered nothing, not an Effect."
    );
    // A note never blocks a Ticket: it is left out, with a warning.
    expect(await run(readNotes(plugin))).toBe("");
});

it("reads the notes of a plugin for one Ticket, fixed and from its function", async () => {
    const plugin = await run(
        loadPlugin((haumea) => [
            haumea.plugin({ name: "rota", notes: "The rota is in the wiki." }),
            haumea.plugin({
                notes: (ticket) =>
                    Effect.map(
                        haumea.CurrentTicket,
                        (current) =>
                            `Ticket ${ticket.id} of ${current.source}: Ana is on call.`
                    ),
            }),
        ])
    );

    expect(await run(readNotes(plugin, { id: "k-7", source: "chat" }))).toBe(
        "The rota is in the wiki.\nTicket k-7 of chat: Ana is on call."
    );
});

class Pool extends Context.Service<Pool, { readonly size: number }>()(
    "test/Pool"
) {}

it("builds no Layer for a command that says it needs none, and for no load", async () => {
    let built = 0;

    const plugin = await run(
        loadPlugin((haumea) =>
            haumea.plugin({
                name: "pooled",
                layer: Layer.effect(
                    Pool,
                    Effect.sync(() => {
                        built += 1;

                        return { size: 4 };
                    })
                ),
                commands: [
                    haumea.command({
                        name: "stored",
                        description: "Print what is stored.",
                        layer: false,
                        run: () =>
                            Effect.flatMap(API.CurrentCommand, (command) =>
                                command.say("nothing stored")
                            ),
                    }),
                    haumea.command({
                        name: "pool",
                        description: "Print the pool.",
                        run: () =>
                            Effect.gen(function* () {
                                const pool = yield* Pool;

                                yield* (yield* API.CurrentCommand).say(
                                    `pool of ${pool.size}`
                                );
                            }),
                    }),
                ],
            })
        )
    );

    // Loading a plugin builds nothing.
    expect(built).toBe(0);
    expect(await run(runCommand(plugin, "stored"))).toEqual(["nothing stored"]);
    expect(built).toBe(0);
    // A command that reads a service of the Layer builds it for its run, and closes it after.
    expect(await run(runCommand(plugin, "pool"))).toEqual(["pool of 4"]);
    expect(built).toBe(1);

    // Opened as serving opens it: one build for every call after it.
    await run(
        Effect.gen(function* () {
            yield* startPlugin(plugin);
            yield* runCommand(plugin, "pool");
            yield* runCommand(plugin, "pool");
        })
    );
    expect(built).toBe(2);
});
