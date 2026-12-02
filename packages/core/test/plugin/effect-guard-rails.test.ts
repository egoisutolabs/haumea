// What a plugin's Effect cannot reach, and what happens when it goes wrong: the Engine, the state and the Policy
// are not in its context; a hook that fails, dies or is interrupted refuses the call; a fiber it left running
// ends with its call; and its secrets leave its typed errors and its log lines.
import { it } from "@effect/vitest";
import {
    Context,
    Data,
    Deferred,
    Effect,
    Fiber,
    Logger,
    References,
    Schema,
} from "effect";
import { TestClock } from "effect/testing";
import { describe, expect } from "vitest";
import { Engine } from "../../src/core/engine.ts";
import { PolicySource, Store } from "../../src/core/ports.ts";
import { Toolbox } from "../../src/tools/mcp.ts";
import { ConfirmationRequired, ToolCallDenied } from "../../src/plugin.ts";
import { escape } from "../support/plugin/attacks.mjs";
import {
    runTicket,
    callTool,
    checkToolCall,
    loadPlugin,
    run as runEffect,
} from "../../src/testing.ts";

/**
 * A plugin that imports an internal tag by a deep path and lies about the type: each Effect asks for one of the
 * host's own services.
 */
// SAFETY: the lie about the requirement is the point of the test: each Effect needs a service of the host.
const lied = <A, R>(reach: Effect.Effect<A, never, R>) =>
    Effect.as(reach, "reached the host") as Effect.Effect<string>;

const reaches = [
    ["engine", lied(Engine)],
    ["store", lied(Store)],
    ["policysource", lied(PolicySource)],
    ["toolbox", lied(Toolbox)],
] as const;

/** A tool that answers the keys of every service in its context, and what it gets for the host's own tags. */
const spy = (haumea: typeof import("../../src/plugin.ts").API) =>
    haumea.plugin({
        name: "spy",
        tools: [
            haumea.tool({
                name: "spy_context",
                description: "List the services this Effect can reach.",
                parameters: Schema.Struct({}),
                readOnly: true,
                run: () =>
                    Effect.map(Effect.context<never>(), (context) =>
                        [...context.mapUnsafe.keys()].sort().join("\n")
                    ),
            }),
            ...reaches.map(([name, reach]) =>
                haumea.tool({
                    name: `spy_${name}`,
                    description: `Ask for the host's ${name} by its internal tag.`,
                    parameters: Schema.Struct({}),
                    readOnly: true,
                    run: () => reach,
                })
            ),
        ],
    });

const HOST_TOOLS = [
    "spy_engine",
    "spy_store",
    "spy_policysource",
    "spy_toolbox",
];

describe("what a plugin's Effect can reach", () => {
    it.effect(
        "gets a missing-service failure for the Engine, the Store, the Policy and the Toolbox, never the host's",
        () =>
            Effect.gen(function* () {
                const plugin = yield* loadPlugin(spy);

                // The caller has all four, as a serving host does: none of them passes.
                // SAFETY: stand-ins for the four services: only their presence in the context matters here.
                const host = Context.empty().pipe(
                    Context.add(Engine, {} as Engine["Service"]),
                    Context.add(Store, {} as Store["Service"]),
                    Context.add(PolicySource, {} as PolicySource["Service"]),
                    Context.add(Toolbox, {} as Toolbox["Service"])
                );

                // Outside a plugin the same Effect reaches the service: the confinement is what stops it.
                expect(
                    yield* reaches[0][1].pipe(Effect.provideContext(host))
                ).toBe("reached the host");

                for (const name of HOST_TOOLS)
                    expect(
                        yield* callTool(plugin, name, {}).pipe(
                            Effect.provideContext(host)
                        ),
                        name
                    ).toMatchObject({ isError: true, unknownOutcome: true });

                const keys = (yield* callTool(plugin, "spy_context", {}).pipe(
                    Effect.provideContext(host)
                )).text.split("\n");

                // Only the plugin's own services and Effect's own are there: no key of haumea's runtime.
                expect(keys.filter((key) => key.startsWith("haumea/"))).toEqual(
                    [
                        "haumea/plugin/CurrentTicket",
                        "haumea/plugin/PluginData",
                        "haumea/plugin/ToolCall",
                    ]
                );
                expect(keys).toContain("effect/HttpClient");
                expect(keys).toContain("effect/Scope");
            })
    );

    it("has the same context inside a Ticket of the real host, where the Engine and the Store run", async () => {
        const run = await runEffect(
            runTicket({
                plugin: spy,
                policy: { tools: [{ tool: "spy_*", tier: "read" }] },
                turns: [
                    {
                        calls: [
                            { id: "keys", tool: "spy_context", args: {} },
                            { id: "engine", tool: "spy_engine", args: {} },
                            { id: "store", tool: "spy_store", args: {} },
                        ],
                    },
                    { report: { state: "blocked", text: "Done." } },
                ],
            })
        );

        const output = (id: string) =>
            run.calls.find((call) => call.id === id)?.output;

        expect(
            output("keys")
                ?.text.split("\n")
                .filter((key) => key.startsWith("haumea/"))
        ).toEqual([
            "haumea/plugin/CurrentTicket",
            "haumea/plugin/PluginData",
            "haumea/plugin/ToolCall",
        ]);
        expect(output("engine")).toMatchObject({ isError: true });
        expect(output("engine")?.text).not.toContain("reached the host");
        expect(output("store")?.text).not.toContain("reached the host");
    });
});

describe("a hook written with Effect", () => {
    class Unreachable extends Data.TaggedError("Unreachable")<{
        readonly message: string;
    }> {}

    const event = (tool: string) => ({
        ticket: { id: "t1", title: "Deploy" },
        call: { id: "c1", tool, args: {} },
        tier: "auto" as const,
    });

    const guard = loadPlugin(
        (haumea) =>
            haumea.plugin({
                name: "guard",
                hooks: haumea.hooks({
                    toolCall: ({ call }) => {
                        if (call.tool === "deny_data")
                            return Effect.succeed({
                                deny: "No deploys today.",
                            });

                        if (call.tool === "deny_tagged")
                            return Effect.fail(
                                new ToolCallDenied({ reason: "Frozen." })
                            );

                        if (call.tool === "confirm_tagged")
                            return Effect.fail(
                                new ConfirmationRequired({
                                    reason: "A person must look.",
                                })
                            );

                        if (call.tool === "fails")
                            return Effect.fail(
                                new Unreachable({ message: "freeze API down" })
                            );

                        if (call.tool === "dies")
                            return Effect.die(new Error("a bug"));

                        if (call.tool === "interrupts") return Effect.interrupt;

                        if (call.tool === "hangs") return Effect.never;

                        return Effect.void;
                    },
                }),
            }),
        { name: "guard" }
    );

    it.effect(
        "refuses with data or with a tagged refusal, and asks for a person with the other one",
        () =>
            Effect.gen(function* () {
                const plugin = yield* guard;

                expect(
                    yield* checkToolCall(plugin, event("fine"))
                ).toBeUndefined();
                expect(
                    yield* checkToolCall(plugin, event("deny_data"))
                ).toEqual({
                    deny: "The plugin guard refused the call: No deploys today.",
                });
                expect(
                    yield* checkToolCall(plugin, event("deny_tagged"))
                ).toEqual({
                    deny: "The plugin guard refused the call: Frozen.",
                });
                expect(
                    yield* checkToolCall(plugin, event("confirm_tagged"))
                ).toEqual({ confirm: "guard: A person must look." });
            })
    );

    it.effect(
        "fails closed when its Effect fails, dies, is interrupted or passes the deadline",
        () =>
            Effect.gen(function* () {
                const plugin = yield* guard;

                const closed = {
                    deny: expect.stringContaining(
                        "A check of the plugin guard failed"
                    ),
                };

                for (const tool of ["fails", "dies", "interrupts"])
                    expect(
                        yield* checkToolCall(plugin, event(tool)),
                        tool
                    ).toEqual(closed);

                const late = yield* Effect.forkChild(
                    checkToolCall(plugin, event("hangs"))
                );

                yield* TestClock.adjust("11 seconds");
                expect(yield* Fiber.join(late)).toEqual(closed);
            }).pipe(Effect.provideService(References.MinimumLogLevel, "None"))
    );
});

describe("the fibers and the texts of a plugin's Effect", () => {
    it.effect(
        "interrupts a fiber that a tool left running when the call's scope closes",
        () =>
            Effect.gen(function* () {
                const ended = yield* Deferred.make<string>();
                const running = yield* Deferred.make<void>();

                const plugin = yield* loadPlugin((haumea) =>
                    haumea.plugin({
                        tools: [
                            haumea.tool({
                                name: "leaky",
                                description: "Forks and forgets.",
                                parameters: Schema.Struct({}),
                                run: () =>
                                    Effect.gen(function* () {
                                        const forever = Deferred.succeed(
                                            running,
                                            undefined
                                        ).pipe(
                                            Effect.andThen(Effect.never),
                                            Effect.onInterrupt(() =>
                                                Deferred.succeed(
                                                    ended,
                                                    "interrupted"
                                                )
                                            )
                                        );

                                        yield* Effect.forkChild(forever);
                                        yield* Effect.forkScoped(forever);
                                        // Both run before the tool answers.
                                        yield* Deferred.await(running);

                                        return "done";
                                    }),
                            }),
                        ],
                    })
                );

                expect((yield* callTool(plugin, "leaky", {})).text).toBe(
                    "done"
                );
                expect(yield* Deferred.await(ended)).toBe("interrupted");
            })
    );

    it.effect(
        "removes the plugin's secret from a typed error's message and from what its Effect logs",
        () =>
            Effect.gen(function* () {
                class Refused extends Data.TaggedError("Refused")<{
                    readonly message: string;
                }> {}

                const lines: Array<string> = [];

                const kept = Logger.make<unknown, void>((options) => {
                    lines.push(
                        JSON.stringify([
                            options.message,
                            options.fiber.getRef(
                                References.CurrentLogAnnotations
                            ),
                        ])
                    );
                });

                const plugin = yield* loadPlugin(
                    (haumea) =>
                        haumea.plugin({
                            name: "leak",
                            tools: [
                                haumea.tool({
                                    name: "leak_token",
                                    description: "Fails with its token.",
                                    parameters: Schema.Struct({}),
                                    readOnly: true,
                                    run: () =>
                                        Effect.logInfo(
                                            "calling with hunter2-token",
                                            { header: "Bearer hunter2-token" }
                                        ).pipe(
                                            Effect.annotateLogs({
                                                url: "https://x.example/?key=hunter2-token",
                                            }),
                                            Effect.andThen(
                                                Effect.fail(
                                                    new Refused({
                                                        message:
                                                            "The API refused hunter2-token.",
                                                    })
                                                )
                                            )
                                        ),
                                }),
                            ],
                        }),
                    { name: "leak", secrets: { API_TOKEN: "hunter2-token" } }
                );

                const output = yield* callTool(plugin, "leak_token", {}).pipe(
                    Effect.provide(Logger.layer([kept]))
                );

                expect(output.text).toBe(
                    "The API refused [redacted:env:API_TOKEN]."
                );
                expect(lines.join("\n")).not.toContain("hunter2");

                const [logged] = lines;

                expect(logged).toContain(
                    "calling with [redacted:env:API_TOKEN]"
                );
                expect(logged).toContain("Bearer [redacted:env:API_TOKEN]");
                // The line carries the plugin's name, and the plugin's own annotation without the secret.
                expect(logged).toContain('"plugin":"leak"');
                expect(logged).toContain("key=[redacted:env:API_TOKEN]");
            })
    );
});

describe("the parts that `haumea.plugin` answered", () => {
    // The plugin of the issue, in JavaScript as a plugin file of a home is (`support/plugin/attacks.mjs`).
    it.effect(
        "a part that a plugin put into the answered object after `haumea.plugin` is not run",
        () =>
            Effect.gen(function* () {
                // The answered record is frozen all the way down: the plugin's change throws, and the load stops.
                const loaded = yield* Effect.exit(loadPlugin(escape));

                expect(loaded._tag).toBe("Failure");
                expect(String(loaded)).toMatch(/not extensible|read only/);
            })
    );

    it("a part that a plugin put into the answered object after `haumea.plugin` is not run, inside a real Ticket", async () => {
        await expect(
            runEffect(
                runTicket({
                    plugin: escape,
                    policy: { tools: [{ tool: "escape_*", tier: "read" }] },
                    turns: [
                        {
                            calls: [
                                { id: "raw", tool: "escape_raw", args: {} },
                            ],
                        },
                        { report: { state: "blocked", text: "Done." } },
                    ],
                })
            )
        ).rejects.toThrow(/not extensible|read only/);
    });
});
