// Owns checks of guarded panel requests, render failures and deadlines.
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { API } from "../../src/plugins/api.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import type { PluginPanel } from "../../src/plugins/panel.ts";
import { serve } from "../support/admin-plugins.ts";

const path = "/api/plugin-panel?plugin=0&panel=0";

const panel = (render: PluginPanel["render"]): PluginPanel => ({
    id: "queue",
    title: "Queue",
    render,
});

const plugin = (...panels: PluginPanel[]) =>
    loadedPlugin("queue", API.plugin({ panels }));

it("routes equal panel ids to the plugin that owns each heading", async () => {
    const server = serve(
        plugin(panel(() => Effect.succeed([{ kind: "text", text: "First" }]))),
        plugin(panel(() => Effect.succeed([{ kind: "text", text: "Second" }])))
    );

    const inventory = JSON.parse((await server.call()).text);
    const route = inventory[1].panels[0].path;
    expect(route).toBe("/api/plugin-panel?plugin=1&panel=0");
    expect(
        JSON.parse((await server.call(undefined, "GET", route)).text)
    ).toEqual({
        blocks: [{ kind: "text", text: "Second" }],
    });
});

it.each(["Effect"])(
    "renders an %s through the guarded read route",
    async () => {
        const blocks = [{ kind: "text", text: "Ready" }] as const;

        const render = vi.fn(() => Effect.succeed(blocks));

        const server = serve(plugin(panel(render)));
        const inventory = JSON.parse((await server.call()).text);
        expect(inventory[0].panels).toEqual([
            { id: "queue", title: "Queue", pin: false, path },
        ]);
        expect(render).not.toHaveBeenCalled();

        for (const headers of [
            {},
            { host: "evil.example:3979" },
            { host: "localhost:3979", origin: "https://evil.example" },
        ]) {
            expect((await server.call(headers, "GET", path)).status).toBe(403);
        }

        expect(render).not.toHaveBeenCalled();
        expect((await server.call(undefined, "POST", path)).status).toBe(404);
        expect(
            JSON.parse((await server.call(undefined, "GET", path)).text)
        ).toEqual({ blocks });
        expect(render).toHaveBeenCalledOnce();
    }
);

it.each(["throw", "fail", "die", "invalid", "plain"])(
    "keeps a %s failure inside its panel",
    async (kind) => {
        const server = serve(
            plugin(
                panel(() => {
                    if (kind === "fail") {
                        // SAFETY: models a render whose Effect fails, which the type of a render does not allow.
                        return Effect.fail(new Error("offline")) as never;
                    }

                    if (kind === "plain") {
                        // SAFETY: models a render of a JavaScript plugin that answers no Effect.
                        return [] as never;
                    }

                    if (kind === "die") return Effect.die("offline");

                    if (kind === "invalid") {
                        // SAFETY: models a malformed answer from a JavaScript plugin.
                        return Effect.succeed([
                            { kind: "text", text: 3 },
                        ]) as never;
                    }

                    throw new Error("offline");
                })
            )
        );

        expect(
            JSON.parse((await server.call(undefined, "GET", path)).text)
        ).toEqual({ error: "Panel failed." });
        expect(server.logs.join(" ")).toContain(
            kind === "invalid"
                ? '[0][\\"text\\"]'
                : kind === "plain"
                  ? "answered a list, not an Effect"
                  : "offline"
        );
    }
);

it("answers a missing panel without executing another render", async () => {
    const render = vi.fn(() => Effect.succeed([]));
    const server = serve(plugin(panel(render)));

    for (const query of [
        "",
        "?plugin=0&panel=9",
        "?plugin=-1&panel=0",
        "?plugin=0&panel=",
        "?plugin=0&panel=0.0",
    ]) {
        expect(
            JSON.parse(
                (
                    await server.call(
                        undefined,
                        "GET",
                        `/api/plugin-panel${query}`
                    )
                ).text
            )
        ).toEqual({ error: "Panel not found." });
    }

    expect(render).not.toHaveBeenCalled();
});
