// A plugin's Layer and its scoped start: built once when serving starts, shared by every Effect part, closed in
// reverse order at shutdown, isolated from other plugins, and a load fault when it cannot be built.
import { it } from "@effect/vitest";
import { Context, Effect, Exit, Layer, Schema, Scope } from "effect";
import { describe, expect } from "vitest";
import type { LoadedPlugin } from "../../src/plugins/loaded.ts";
import { PluginLifecycle } from "../../src/plugins/lifecycle.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { API, PluginData, Settings } from "../../src/plugin.ts";
import { callTool, loadPlugin, startPlugin } from "../../src/testing.ts";

const serving = (plugins: ReadonlyArray<LoadedPlugin>) =>
    PluginLifecycle.pipe(Layer.provide(Layer.succeed(Plugins, plugins)));

class Client extends Context.Service<
    Client,
    { readonly read: Effect.Effect<string> }
>()("test/Client") {}

class Pool extends Context.Service<Pool, { readonly size: number }>()(
    "test/Pool"
) {}

/** A plugin with a pool and a client on it, both with finalizers, and a scoped start. `events` records the order. */
const clientPlugin = (events: Array<string>, name = "client") =>
    loadPlugin(
        (haumea) => {
            const pool = Layer.effect(
                Pool,
                Effect.acquireRelease(
                    Effect.sync(() => {
                        events.push(`${name}: pool opened`);

                        return { size: 2 };
                    }),
                    () => Effect.sync(() => events.push(`${name}: pool closed`))
                )
            );

            const client = Layer.effect(
                Client,
                Effect.gen(function* () {
                    const { size } = yield* Pool;

                    yield* Effect.acquireRelease(
                        Effect.sync(() =>
                            events.push(`${name}: client opened`)
                        ),
                        () =>
                            Effect.sync(() =>
                                events.push(`${name}: client closed`)
                            )
                    );

                    return { read: Effect.succeed(`${name} pool of ${size}`) };
                })
            );

            return haumea.plugin({
                name,
                layer: client.pipe(Layer.provideMerge(pool)),
                start: Effect.acquireRelease(
                    Effect.flatMap(Client, (opened) =>
                        Effect.map(opened.read, (text) =>
                            events.push(`${name}: started with ${text}`)
                        )
                    ),
                    () => Effect.sync(() => events.push(`${name}: stopped`))
                ),
                tools: [
                    haumea.tool({
                        name: `${name}_read`,
                        description: "Read through the client.",
                        parameters: Schema.Struct({}),
                        readOnly: true,
                        run: () =>
                            Effect.flatMap(Client, (opened) => opened.read),
                    }),
                ],
            });
        },
        { name }
    );

describe("a plugin's Layer", () => {
    it.effect(
        "is built once at start for every call, and closed at shutdown, last finalizer first",
        () =>
            Effect.gen(function* () {
                const events: Array<string> = [];
                const plugin = yield* clientPlugin(events);

                expect(events).toEqual([]);

                const scope = yield* Scope.make();

                yield* Layer.buildWithScope(serving([plugin]), scope);

                for (const _ of [1, 2])
                    expect(
                        (yield* callTool(plugin, "client_read", {})).text
                    ).toBe("client pool of 2");

                expect(events).toEqual([
                    "client: pool opened",
                    "client: client opened",
                    "client: started with client pool of 2",
                ]);

                yield* Scope.close(scope, Exit.void);

                expect(events.slice(3)).toEqual([
                    "client: stopped",
                    "client: client closed",
                    "client: pool closed",
                ]);
            })
    );

    it.effect(
        "is built for one call and closed after it when the plugin was not started",
        () =>
            Effect.gen(function* () {
                const events: Array<string> = [];
                const plugin = yield* clientPlugin(events);

                yield* callTool(plugin, "client_read", {});

                expect(events).toEqual([
                    "client: pool opened",
                    "client: client opened",
                    "client: client closed",
                    "client: pool closed",
                ]);
            })
    );

    it.effect(
        "is replaced by a test's Layer, and the plugin's own is then never built",
        () =>
            Effect.gen(function* () {
                const events: Array<string> = [];
                const plugin = yield* clientPlugin(events);

                yield* startPlugin(plugin, {
                    layer: Layer.succeed(Client, {
                        read: Effect.succeed("a fake client"),
                    }),
                });

                expect((yield* callTool(plugin, "client_read", {})).text).toBe(
                    "a fake client"
                );
                expect(events).toEqual(["client: started with a fake client"]);
            })
    );

    it.effect(
        "does not show one plugin's service to another plugin with the same key",
        () =>
            Effect.gen(function* () {
                const events: Array<string> = [];

                const plugins = yield* Effect.all([
                    clientPlugin(events, "first"),
                    clientPlugin(events, "second"),
                ]);

                // A third plugin reads the same key and has no Layer: it gets nothing of the other two.
                const stranger = yield* loadPlugin(
                    (haumea) =>
                        haumea.plugin({
                            name: "stranger",
                            tools: [
                                API.tool({
                                    name: "stranger_read",
                                    description: "Read a client nobody gave.",
                                    parameters: Schema.Struct({}),
                                    // SAFETY: the wrong requirement is the point of the test.
                                    run: () =>
                                        Effect.flatMap(
                                            Client,
                                            (opened) => opened.read
                                        ) as Effect.Effect<string>,
                                }),
                            ],
                        }),
                    { name: "stranger" }
                );

                yield* Layer.build(serving([...plugins, stranger]));

                const [first, second] = plugins;

                expect((yield* callTool(first, "first_read", {})).text).toBe(
                    "first pool of 2"
                );
                expect((yield* callTool(second, "second_read", {})).text).toBe(
                    "second pool of 2"
                );
                expect(
                    yield* callTool(stranger, "stranger_read", {})
                ).toMatchObject({ isError: true, unknownOutcome: true });
            })
    );

    it.effect(
        "stops the start with the plugin's name and the cause when it cannot be built, and closes what opened",
        () =>
            Effect.gen(function* () {
                const events: Array<string> = [];
                const good = yield* clientPlugin(events);

                const bad = yield* loadPlugin(
                    (haumea) =>
                        haumea.plugin({
                            name: "bad-client",
                            layer: Layer.effect(
                                Client,
                                Effect.fail(
                                    new Error("offline-private-secret refused")
                                )
                            ),
                        }),
                    {
                        name: "bad-client",
                        secrets: { CLIENT_KEY: "offline-private-secret" },
                    }
                );

                const failure = yield* Layer.build(serving([good, bad])).pipe(
                    Effect.scoped,
                    Effect.flip
                );

                expect(failure.message).toBe(
                    "The plugin bad-client did not start: its Layer failed: Error: [redacted:env:CLIENT_KEY] refused"
                );
                expect(events.at(-1)).toBe("client: pool closed");
            })
    );
});

describe("a plugin's settings as a service", () => {
    class RotaSettings extends Settings<RotaSettings>()(
        "rota",
        Schema.Struct({ url: Schema.String, token: Schema.String })
    ) {}

    class Rota extends Context.Service<Rota, { readonly origin: string }>()(
        "test/Rota"
    ) {}

    const configured = (haumea: typeof import("../../src/plugin.ts").API) =>
        haumea.configure({
            settings: RotaSettings,
            layer: Layer.effect(
                Rota,
                Effect.map(RotaSettings, ({ url }) => ({ origin: url }))
            ),
            tools: [
                haumea.tool({
                    name: "rota_where",
                    description: "Where the rota is.",
                    parameters: Schema.Struct({}),
                    run: () =>
                        Effect.gen(function* () {
                            const { token } = yield* RotaSettings;
                            const { origin } = yield* Rota;
                            const data = yield* PluginData;

                            yield* data.store("seen").set("origin", origin);

                            return `${origin} with ${token}`;
                        }),
                }),
            ],
        });

    it.effect(
        "decodes the entry once, gives it to the Layer and the tools, and redacts a secret of it",
        () =>
            Effect.gen(function* () {
                const plugin = yield* loadPlugin(configured, {
                    settings: {
                        rota: {
                            url: "https://rota.example",
                            token: "s3cret-token",
                        },
                    },
                    secrets: { ROTA_TOKEN: "s3cret-token" },
                });

                expect(plugin.name).toBe("rota");
                expect((yield* callTool(plugin, "rota_where", {})).text).toBe(
                    "https://rota.example with [redacted:env:ROTA_TOKEN]"
                );
            })
    );

    it.effect(
        "refuses an entry that does not fit, as `haumea.configure` does",
        () =>
            Effect.gen(function* () {
                const failure = yield* loadPlugin(configured, {
                    settings: { rota: { url: 7 } },
                }).pipe(Effect.flip);

                expect(failure.message).toContain("pluginSettings.rota.url");
            })
    );
});
