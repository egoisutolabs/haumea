// Owns checks of the guarded loaded plugin inventory.
import { Effect, Schema } from "effect";
import { expect, it, vi } from "vitest";
import { API } from "../../src/plugins/api.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import { loadPlugins } from "../../src/plugins/load.ts";
import { plugin, serve } from "../support/admin-plugins.ts";

it("refuses foreign hosts, ports and origins before calling status", async () => {
    const status = vi.fn(() => Effect.succeed([]));
    const server = serve(plugin(status));

    for (const headers of [
        {},
        { host: "evil.example:3979" },
        { host: "localhost:3978" },
        { host: "localhost:3979", origin: "https://evil.example" },
    ]) {
        expect((await server.call(headers)).status).toBe(403);
    }

    expect(status).not.toHaveBeenCalled();
    expect(
        (
            await server.call({
                host: "127.0.0.1:3979",
                origin: "http://127.0.0.1:3979",
            })
        ).status
    ).toBe(200);
    expect(status).toHaveBeenCalledOnce();
    expect((await server.call(undefined, "POST")).status).toBe(404);
    expect(status).toHaveBeenCalledOnce();
});

it("lists loaded parts, origin and notes presence without exposing notes", async () => {
    const loaded = loadedPlugin(
        "@team/queue",
        API.plugin({
            name: "queue",
            notes: "Private worker facts",
            sources: [
                {
                    kind: "queue",
                    description: "Queue",
                    load: () => Effect.die("unused"),
                },
            ],
            tools: [
                API.tool({
                    name: "queue_read",
                    description: "Read",
                    parameters: Schema.Struct({}),
                    run: () => Effect.succeed("ok"),
                }),
            ],
            hooks: API.hooks({
                toolCall: () => Effect.sync(() => undefined),
                activity: () => Effect.sync(() => undefined),
            }),
            skills: [
                {
                    name: "queue-runbook",
                    description: "How to read the queue",
                    text: "Private skill text",
                },
            ],
            start: Effect.void,
            commands: [
                API.command({
                    name: "queue-check",
                    description: "Check",
                    run: () => Effect.void,
                }),
            ],
        })
    );

    const answer = await serve(loaded, plugin()).call();
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.text)).toEqual([
        {
            name: "queue",
            origin: "@team/queue",
            originShort: "@team/queue",
            bundled: false,
            sources: ["queue"],
            tools: ["queue_read"],
            hooks: ["toolCall", "activity"],
            commands: ["queue-check"],
            skills: ["queue-runbook"],
            agents: [],
            models: [],
            hasNotes: true,
            hasStart: true,
            status: [],
            panels: [],
        },
        {
            name: "queue",
            origin: "@team/queue",
            originShort: "@team/queue",
            bundled: false,
            sources: [],
            tools: [],
            hooks: [],
            commands: [],
            skills: [],
            agents: [],
            models: [],
            hasNotes: false,
            hasStart: false,
            status: [],
            panels: [],
        },
    ]);
    expect(answer.text).not.toContain("Private worker facts");
    expect(answer.text).not.toContain("Private skill text");
    expect(JSON.parse((await serve().call()).text)).toEqual([]);
});

it("retains the package origin of a plugin built from settings", async () => {
    const plugins = await Effect.runPromise(
        loadPlugins({
            files: [],
            bundled: [
                {
                    name: "@team/queue",
                    plugin: () =>
                        API.configure({
                            settings: API.Settings()(
                                "queue",
                                Schema.Struct({})
                            ),
                            make: () => ({
                                status: () => Effect.sync(() => []),
                            }),
                        }),
                },
            ],
            reserved: new Set(),
            settings: {},
        })
    );

    const listed = JSON.parse((await serve(...plugins).call()).text)[0];

    expect(listed.origin).toBe("@team/queue");
    // A plugin that comes with the command is marked: the page lists those apart from the setup's own.
    expect(listed.bundled).toBe(true);
});

it("refuses a status part that is not a function at load", () => {
    // SAFETY: the bad field models a plugin written in JavaScript.
    const parts = { status: "ready" } as never;

    expect(() => loadedPlugin("queue", API.plugin(parts))).toThrow("status");
});
