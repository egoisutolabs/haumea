// A plugin's Layer and its scoped start belong to serving: they open once when serving starts, in order, and what
// they acquired is released when serving stops, also when a later plugin did not start.
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it, vi } from "vitest";

import type { LoadedPlugin } from "../../src/plugins/loaded.ts";
import { PluginLifecycle } from "../../src/plugins/lifecycle.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { callTool, loadPlugin, run } from "../../src/testing.ts";

const serving = (plugins: ReadonlyArray<LoadedPlugin>) =>
    PluginLifecycle.pipe(Layer.provide(Layer.succeed(Plugins, plugins)));

/** A start that calls `opened` when serving starts and `closed` when it stops. */
const client = (opened: () => void, closed: () => void) =>
    Effect.acquireRelease(Effect.sync(opened), () => Effect.sync(closed));

describe("plugin lifetime", () => {
    it("opens one client only when serving, shares it with tools, and closes it at shutdown", async () => {
        let state = "closed";

        const opened = vi.fn(() => {
            state = "open";
        });

        const plugin = await run(
            loadPlugin((h) =>
                h.plugin({
                    start: client(opened, () => {
                        state = "closed";
                    }),
                    tools: [
                        h.tool({
                            name: "client",
                            description: "Read client",
                            parameters: Schema.Struct({}),
                            run: () => Effect.sync(() => state),
                        }),
                    ],
                })
            )
        );

        expect(opened).not.toHaveBeenCalled();
        const layer = serving([plugin]);
        await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    yield* Layer.build(Layer.mergeAll(layer, layer));
                    expect(opened).toHaveBeenCalledTimes(1);
                    expect((yield* callTool(plugin, "client", {})).text).toBe(
                        "open"
                    );
                })
            )
        );
        expect(state).toBe("closed");
    });

    it("releases what a start acquired only at shutdown, also when the serving scope is interrupted", async () => {
        const stopped = vi.fn();

        const plugin = await run(
            loadPlugin((h) =>
                h.plugin({ start: client(() => undefined, stopped) })
            )
        );

        // What the test saw while haumea served. It is checked after the run: a failed `expect` inside the run
        // would only be one more reason for its exit, which the run does not throw.
        let ranWhileServing: boolean | undefined;

        const exit = await Effect.runPromiseExit(
            Effect.scoped(
                Effect.gen(function* () {
                    yield* Layer.build(serving([plugin]));
                    ranWhileServing = stopped.mock.calls.length > 0;
                    yield* Effect.interrupt;
                })
            )
        );

        expect(exit._tag).toBe("Failure");
        expect(ranWhileServing).toBe(false);
        expect(stopped).toHaveBeenCalledTimes(1);
    });

    it.each(["fail", "die", "interrupt"])(
        "names a start that ends badly (%s), stops startup and closes earlier clients",
        async (mode) => {
            const stopped = vi.fn();
            const later = vi.fn();
            const broken = new Error("offline-private-secret");

            const plugins = await Promise.all([
                run(
                    loadPlugin((h) =>
                        h.plugin({ start: client(() => undefined, stopped) })
                    )
                ),
                run(
                    loadPlugin(
                        (h) =>
                            h.plugin({
                                name: "bad-client",
                                start:
                                    mode === "fail"
                                        ? Effect.fail(broken)
                                        : mode === "die"
                                          ? Effect.die(broken)
                                          : Effect.interrupt,
                            }),
                        // The secret that the host handed to this plugin.
                        { secrets: { CLIENT_KEY: "offline-private-secret" } }
                    )
                ),
                run(loadPlugin((h) => h.plugin({ start: Effect.sync(later) }))),
            ]);

            await expect(
                Effect.runPromise(Effect.scoped(Layer.build(serving(plugins))))
            ).rejects.toThrow(
                mode === "interrupt"
                    ? "The plugin bad-client did not start: its start failed: it interrupted itself"
                    : "The plugin bad-client did not start: its start failed: Error: [redacted:env:CLIENT_KEY]"
            );
            expect(stopped).toHaveBeenCalledTimes(1);
            expect(later).not.toHaveBeenCalled();
        }
    );

    it.each(["fail", "throw", "die", "interrupt"])(
        "names a Layer that cannot build (%s) with the plugin and the part, and without its secret",
        async (mode) => {
            const broken = new Error("kaboom with tok-LAYER-SECRET-7");

            const plugin = await run(
                loadPlugin(
                    (h) =>
                        h.plugin({
                            name: "lthrow",
                            layer: Layer.effectDiscard(
                                mode === "fail"
                                    ? Effect.fail(broken)
                                    : mode === "die"
                                      ? Effect.die(broken)
                                      : mode === "interrupt"
                                        ? Effect.interrupt
                                        : Effect.sync(() => {
                                              throw broken;
                                          })
                            ),
                        }),
                    { secrets: { L_TOKEN: "tok-LAYER-SECRET-7" } }
                )
            );

            await expect(
                Effect.runPromise(Effect.scoped(Layer.build(serving([plugin]))))
            ).rejects.toThrow(
                mode === "interrupt"
                    ? "The plugin lthrow did not start: its Layer failed: it interrupted itself"
                    : "The plugin lthrow did not start: its Layer failed: Error: kaboom with [redacted:env:L_TOKEN]"
            );
        }
    );

    it("continues closing clients when one release fails or dies", async () => {
        const stopped = vi.fn();

        const plugins = await Promise.all([
            run(
                loadPlugin((h) =>
                    h.plugin({ start: client(() => undefined, stopped) })
                )
            ),
            run(
                loadPlugin((h) =>
                    h.plugin({
                        start: Effect.acquireRelease(Effect.void, () =>
                            Effect.die("stop broke")
                        ),
                    })
                )
            ),
        ]);

        await Effect.runPromise(Effect.scoped(Layer.build(serving(plugins))));
        expect(stopped).toHaveBeenCalledTimes(1);
    });
});
