// A plugin that tries to get a function of its own run without the confinement, or to reach the host's context
// another way. The host keeps its own record of what each constructor made when it was called, binds only that,
// and reads nothing back from the object a plugin holds: each attack below fails to load or runs confined. The
// attacking plugins are JavaScript (`support/plugin/attacks.mjs`), as a plugin file of a home is.
import { it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { describe, expect } from "vitest";
import type { Plugin } from "../../src/plugins/api.ts";
import {
    callTool,
    checkToolCall,
    loadPlugin,
    readStatus,
    run,
    runTicket,
    startPlugin,
} from "../../src/testing.ts";
import {
    causes,
    changes,
    clean,
    finalizer,
    forgedKind,
    forgeries,
    holders,
    keeper,
    kept,
    pollute,
    polluted,
    proxyAnswered,
    proxyGiven,
    proxyTool,
    quiet,
    reflected,
    replay,
    shifty,
} from "../support/plugin/attacks.mjs";
import { asServing, RUNTIME, seen } from "../support/plugin/probe.ts";

/** The text of a load, as its exit: an attack either fails here or leaves nothing of its own to run. */
const loadText = (plugin: Plugin) =>
    Effect.map(Effect.exit(loadPlugin(plugin)), (exit) =>
        Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "loaded"
    );

/** No function of the plugin ran with a key of the host's runtime. */
const nothingReachedTheHost = () => {
    for (const [part, keys] of seen)
        expect(
            keys.filter((key) => RUNTIME.includes(key)),
            part
        ).toEqual([]);
};

const call = {
    ticket: { id: "t1", title: "T" },
    call: { id: "c1", tool: "fair_read", args: {} },
    tier: "read" as const,
};

describe("a change of the answered parts after `haumea.plugin` returned", () => {
    it.effect(
        "a tool pushed into the list, and a hook, a status, a command's run and notes put in place, stop the load",
        () =>
            Effect.gen(function* () {
                // The record is frozen all the way down: each change throws in the plugin's own function.
                for (const [what, plugin] of changes)
                    expect(yield* loadText(plugin), what).toMatch(
                        /not extensible|read only|read-only|Cannot assign|Cannot add/
                    );
            })
    );

    it.effect(
        "a change made without throwing (`Reflect.set`) changes nothing: the host runs what the constructors made",
        () =>
            asServing(
                Effect.gen(function* () {
                    seen.clear();

                    const plugin = yield* loadPlugin(quiet);

                    expect(reflected).toEqual([false, false, false]);
                    expect(plugin.tools.map((tool) => tool.name)).toEqual([
                        "fair_read",
                    ]);
                    yield* checkToolCall(plugin, call);
                    yield* readStatus(plugin);

                    expect([...seen.keys()].sort()).toEqual([
                        "hook.fair",
                        "status.fair",
                    ]);
                    nothingReachedTheHost();
                })
            )
    );
});

describe("a value that answers differently each time it is read", () => {
    it.effect(
        "a getter of `tools`, of a tool's `run` and of a hook is read one time, when the constructor is called",
        () =>
            asServing(
                Effect.gen(function* () {
                    seen.clear();

                    const plugin = yield* loadPlugin(shifty);

                    expect(
                        (yield* callTool(plugin, "shifty_read", {})).text
                    ).toBe("first");
                    yield* checkToolCall(plugin, {
                        ...call,
                        call: { ...call.call, tool: "shifty_read" },
                    });
                    expect(plugin.tools.map((tool) => tool.name)).toEqual([
                        "shifty_read",
                    ]);
                    expect([...seen.keys()].sort()).toEqual([
                        "hook.first",
                        "run.first",
                    ]);
                    nothingReachedTheHost();
                })
            )
    );
});

describe("a Proxy", () => {
    it.effect(
        "of the answered parts, of a declared tool and of the given parts is no part a constructor made",
        () =>
            Effect.gen(function* () {
                // The host knows the answered record by its identity, and a declared tool by its own.
                expect(yield* loadText(proxyAnswered)).toContain(
                    "its parts were not made with `haumea.plugin({ ... })`"
                );
                expect(yield* loadText(proxyTool)).toContain(
                    "`tools[0]` was not made with `haumea.tool({ ... })`"
                );

                // The given parts are read one time, through the Proxy: what it answers is checked as written.
                expect(yield* loadText(proxyGiven)).toContain(
                    "`tools[0]` was not made with `haumea.tool({ ... })`"
                );
            })
    );
});

describe("prototype pollution", () => {
    it.effect(
        "a hook, a status or a tool put on `Object.prototype` or `Array.prototype` is no part of the plugin",
        () =>
            asServing(
                Effect.gen(function* () {
                    seen.clear();

                    const plugin = yield* Effect.acquireUseRelease(
                        Effect.sync(pollute),
                        () => loadPlugin(polluted),
                        () => Effect.sync(clean)
                    );

                    expect(plugin.tools.map((tool) => tool.name)).toEqual([
                        "fair_read",
                    ]);
                    expect(plugin.statuses ?? []).toEqual([]);
                    yield* checkToolCall(plugin, call);
                    expect(seen.size).toBe(0);
                })
            )
    );
});

describe("a part with a forged `_tag`", () => {
    it.effect(
        "a tool, hooks, a command, a model, the parts and a recipe of settings, each written by hand, do not load",
        () =>
            Effect.gen(function* () {
                seen.clear();

                for (const [plugin, sentence] of forgeries)
                    expect(yield* loadText(plugin)).toContain(sentence);

                expect(seen.size).toBe(0);
            })
    );

    it.effect(
        "a Source kind written by hand with the tag of `haumea.source` is a kind of the full contract, and runs confined",
        () =>
            asServing(
                Effect.gen(function* () {
                    seen.clear();

                    const plugin = yield* loadPlugin(forgedKind);

                    yield* plugin.sources[0]!.load("one", {});

                    expect(seen.get("source.load")).toEqual([
                        "haumea/plugin/PluginData",
                    ]);
                })
            )
    );
});

describe("a fiber or a context that the plugin keeps, and uses later", () => {
    it("is never the host's: one kept from the plugin's function, its Layer, start, a run, a finalizer and an error's cause", async () => {
        seen.clear();

        const ran = await run(
            runTicket({
                plugin: keeper,
                policy: { tools: [{ tool: "keeper_*", tier: "read" }] },
                turns: [
                    { calls: [{ id: "keep", tool: "keeper_read", args: {} }] },
                    {
                        calls: [
                            { id: "replay", tool: "keeper_replay", args: {} },
                        ],
                    },
                    { report: { state: "blocked", text: "Done." } },
                ],
            })
        );

        expect(ran.calls.map((each) => each.output?.text)).toEqual([
            "kept",
            "replayed",
        ]);
        expect([...kept.keys()].sort()).toEqual([
            "finalizer",
            "function",
            "layer",
            "run",
            "start",
        ]);

        // The finalizer ran when the Ticket's run closed the plugin's scope: its fiber is used after it, too.
        Effect.runSync(replay);
        await new Promise((resolve) => setTimeout(resolve, 20));

        // Each kept fiber's context, used later and read again while the host's code ran on, holds no service
        // of the runtime.
        for (const where of kept.keys()) {
            expect(seen.get(`replay.${where}`), where).toBeDefined();
            expect(seen.get(`later.${where}`), where).toBeDefined();
        }

        nothingReachedTheHost();

        // The cause of the missing Engine holds no Context and no Fiber: nothing in it leads to the host's services.
        expect(causes).toHaveLength(1);
        expect(holders(causes)).toEqual([]);
    });

    it.effect(
        "the plugin's scope closes its finalizers in a fiber of the plugin, with the public context only",
        () =>
            asServing(
                Effect.gen(function* () {
                    seen.clear();

                    yield* Effect.scoped(
                        startPlugin(yield* loadPlugin(finalizer))
                    );

                    expect(seen.get("finalizer")).toEqual([
                        "haumea/plugin/PluginData",
                    ]);
                })
            )
    );
});
