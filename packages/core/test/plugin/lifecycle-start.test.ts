// Plugin clients belong to serving, and incompatible contracts fail before any client starts.
import { Effect, Layer } from "effect";
import { describe, expect, it, vi } from "vitest";
import { API, PLUGIN_API_VERSION } from "../../src/plugin.ts";
import type { LoadedPlugin } from "../../src/plugins/loaded.ts";
import { PluginLifecycle } from "../../src/plugins/lifecycle.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { loadPlugin, run } from "../../src/testing.ts";

const serving = (plugins: ReadonlyArray<LoadedPlugin>) =>
    PluginLifecycle.pipe(Layer.provide(Layer.succeed(Plugins, plugins)));

describe("startup deadline and contract", () => {
    it("fails the start of serving when a plugin's start is not ready after thirty seconds, and closes the earlier ones", async () => {
        vi.useFakeTimers();

        try {
            const stopped = vi.fn();
            const interrupted = vi.fn();

            const plugins = await Promise.all([
                run(
                    loadPlugin((h) =>
                        h.plugin({
                            start: Effect.addFinalizer(() =>
                                Effect.sync(stopped)
                            ),
                        })
                    )
                ),
                run(
                    loadPlugin((h) =>
                        h.plugin({
                            name: "slow-client",
                            // The deadline interrupts the start: what it holds is released then.
                            start: Effect.never.pipe(
                                Effect.onInterrupt(() =>
                                    Effect.sync(interrupted)
                                )
                            ),
                        })
                    )
                ),
            ]);

            const result = Effect.runPromise(
                Effect.scoped(Layer.build(serving(plugins)))
            );

            const failed = expect(result).rejects.toThrow(
                "The plugin slow-client did not start: it was not ready after 30 seconds"
            );

            // A plugin's start runs on a fiber of its own: its interruption takes one more turn of the scheduler,
            // which the fake timers run only when time passes.
            await vi.advanceTimersByTimeAsync(30_001);
            await vi.advanceTimersByTimeAsync(10);
            await failed;
            expect(stopped).toHaveBeenCalledOnce();
            expect(interrupted).toHaveBeenCalledOnce();
        } finally {
            vi.useRealTimers();
        }
    });

    it("says what to write for a `start` that is a function, as the plain form had it", async () => {
        await expect(
            run(
                loadPlugin((h) =>
                    // SAFETY: a plugin written for the plain form gives a function.
                    h.plugin({ start: (() => () => undefined) as never })
                )
            )
        ).rejects.toThrow(
            "`start` is a function. It is an Effect now, run in the plugin's scope when serving starts: `start: Effect.acquireRelease(open, close)`."
        );
    });

    it("accepts the current API and an omitted API, but names both numbers for incompatible parts", async () => {
        await expect(
            run(loadPlugin((h) => h.plugin({ api: h.apiVersion })))
        ).resolves.toBeDefined();
        await expect(
            run(loadPlugin((h) => h.plugin({})))
        ).resolves.toBeDefined();
        await expect(
            run(
                loadPlugin((h) => [
                    h.plugin({}),
                    h.plugin({ name: "future", api: PLUGIN_API_VERSION + 1 }),
                ])
            )
        ).rejects.toThrow(
            `future requires API ${PLUGIN_API_VERSION + 1}; haumea provides API ${PLUGIN_API_VERSION}`
        );
    });

    it("rejects malformed activity, start and API fields at load", async () => {
        // SAFETY: JavaScript plugins can give invalid fields; the real loader must reject them.
        const wrong = <Value>(value: Value) => value as never;

        for (const [parts, message] of [
            [{ api: "1" }, "cannot be used"],
            [{ start: true }, "`start` must be an Effect"],
            [
                { hooks: API.hooks({ activity: wrong(true) }) },
                "The hook `activity` must be a function that returns an Effect.",
            ],
        ] as const) {
            await expect(
                run(loadPlugin((h) => h.plugin(wrong(parts))))
            ).rejects.toThrow(message);
        }
    });
});
