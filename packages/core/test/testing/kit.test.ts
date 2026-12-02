// Public helpers preserve plugin validation, refusal, and resource cleanup behavior.
import { Effect } from "effect";
import {
    loadPlugin,
    checkToolCall,
    postSource,
    sendSource,
    type ToolCallInput,
    type Plugin,
    run,
} from "../../src/testing.ts";
import { expect, it } from "vitest";

const event: ToolCallInput = {
    ticket: { id: "t1", title: "Fix checkout", source: "chat" },
    call: { id: "c1", tool: "repair", args: {} },
    tier: "auto",
};

it("loads commands and honors host reservations", async () => {
    const plugin: Plugin = (h) =>
        h.plugin({
            commands: [
                h.command({
                    name: "help",
                    description: "Help",
                    run: () => Effect.sync(() => {}),
                }),
            ],
        });

    expect((await run(loadPlugin(plugin))).commands).toHaveLength(1);
    await expect(
        run(loadPlugin(plugin, { reserved: new Set(["help"]) }))
    ).rejects.toThrow('command "help"');
});

it("rejects a module without a plugin default", async () => {
    await expect(
        run(loadPlugin(new URL("../../src/testing.ts", import.meta.url)))
    ).rejects.toThrow("default export is not a function");
});

it("keeps the first refusal and fails closed when a hook throws", async () => {
    const plugin = await run(
        loadPlugin((h) => [
            h.plugin({
                hooks: h.hooks({
                    toolCall: () => Effect.sync(() => ({ deny: "frozen" })),
                }),
            }),
            h.plugin({
                hooks: h.hooks({
                    toolCall: () =>
                        Effect.sync(() => {
                            throw new Error("must not run");
                        }),
                }),
            }),
        ])
    );

    expect(await run(checkToolCall(plugin, event))).toEqual({
        deny: "The plugin test-plugin refused the call: frozen",
    });

    const broken = await run(
        loadPlugin((h) =>
            h.plugin({
                hooks: h.hooks({
                    toolCall: () => Effect.fail(new Error("offline")),
                }),
            })
        )
    );

    expect(await run(checkToolCall(broken, event))).toMatchObject({
        deny: expect.stringContaining("does not run"),
    });
    expect(
        await run(
            checkToolCall(await run(loadPlugin((h) => h.plugin({}))), event)
        )
    ).toBeUndefined();
});

it("reports missing Source parts", async () => {
    const plugin = await run(
        loadPlugin((h) =>
            h.source({ kind: "bare", description: "", settings: h.anySettings })
        )
    );

    const kind = plugin.sources[0];

    if (kind === undefined) throw new Error("Missing Source");
    await expect(run(postSource(kind, {}, {}))).rejects.toThrow("no routes");
    expect(
        await run(
            sendSource(
                kind,
                {},
                {
                    id: "m1",
                    channel: { source: "test", address: "room" },
                    text: "hi",
                    purpose: "result",
                }
            )
        )
    ).toMatchObject({
        success: false,
        error: expect.stringContaining("no sender"),
    });
});

it("closes sender resources after both successful and failed sends", async () => {
    let closed = 0;
    let fail = false;

    const plugin = await run(
        loadPlugin((h) =>
            h.defineSource({
                kind: "scoped",
                description: "",
                settings: h.Schema.Struct({}),
                make: () => ({
                    scope: () => ({ listened: true, observed: true }),
                    notes: "",
                    channel: h.Effect.acquireRelease(
                        h.Effect.succeed({
                            buttons: false,
                            maxChars: 100,
                            send: () =>
                                fail
                                    ? h.Effect.die("provider failed")
                                    : h.Effect.void,
                        }),
                        () =>
                            h.Effect.sync(() => {
                                closed += 1;
                            })
                    ),
                }),
            })
        )
    );

    const kind = plugin.sources[0];

    if (kind === undefined) throw new Error("Missing Source");

    const message = {
        id: "m1",
        channel: { source: "test", address: "room" },
        text: "hi",
        purpose: "result",
    } as const;

    expect(await run(sendSource(kind, {}, message))).toEqual({ success: true });
    expect(closed).toBe(1);
    fail = true;
    expect(await run(sendSource(kind, {}, message))).toMatchObject({
        success: false,
    });
    expect(closed).toBe(2);
});
