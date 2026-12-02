// Tests that setup URLs and route conflicts use the routes that kinds declare.
import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { expect, it } from "vitest";
import { unconfiguredFiles } from "@haumea/core/plugins/trust/runtime.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import { sourcePosted } from "@haumea/core/plugins/testing/source.ts";
import { defineSource } from "@haumea/core/sources/kind.ts";
import { loadInstances } from "@haumea/core/sources/registry.ts";
import { join } from "node:path";
import { fieldsAt } from "../../src/cli/setup-file.ts";
import { sourceHome } from "./home.ts";

it("prints a simple Source URL that accepts requests even when settings contain a path", async () => {
    const at = await sourceHome();
    at.plugin(`export default h => h.source({
        kind: "pager", description: "Pager", settings: h.anySettings,
        secret: s => s.secret, receive: () => h.Effect.sync(() => ({ thread: "alerts", text: "Help" })),
        setup: () => ({ settings: { secret: "test", path: "/not-a-route" },
            policy: { allowed: [], bots: [], admission: {} },
            people: false, next: "URL <route>" })
    });`);
    await at.run("add", "pager", "ops");

    const plugins = await Effect.runPromise(
        loadPlugins({
            files: unconfiguredFiles([
                join(at.directory, "plugins/custom.mjs"),
            ]),
        })
    );

    const kind = plugins[0]?.sources[0];

    if (kind === undefined) throw new Error("Missing pager kind");
    const url = at.said().match(/URL (https:\/\/<your host>\S+)/)?.[1];
    const path = url?.replace("https://<your host>", "");

    if (path === undefined) throw new Error("Missing printed URL");

    const settings = fieldsAt(
        fieldsAt(fieldsAt(at.config(), "sources"), "ops"),
        "settings"
    );

    expect((await Effect.runPromise(kind.load("ops", settings))).route).toBe(
        "/sources/ops"
    );

    const result = await Effect.runPromise(
        sourcePosted(
            kind,
            settings,
            {},
            {
                id: "ops",
                path,
                headers: { "x-haumea-token": "test" },
            }
        )
    );

    expect(result.status).toBe(202);
    expect(result.admitted).toHaveLength(1);
    await at.run("list");
    expect(at.said().split("\n").at(-1)).toContain("/sources/ops");
});

const kind = (route?: string) =>
    defineSource({
        kind: "custom",
        description: "Custom route",
        settings: Schema.Record(Schema.String, Schema.Json),
        make: ({ id }) => {
            const parts = {
                routes: HttpRouter.add(
                    "POST",
                    route === undefined
                        ? `/sources/${id}`
                        : `/${route.replace(/^\/+/, "")}`,
                    HttpServerResponse.empty({ status: 202 })
                ),
                scope: () => ({ listened: true, observed: true }),
                notes: "Custom",
            };

            return route === undefined ? parts : { ...parts, route };
        },
    });

it("rejects shared declared routes even when each path setting is different", async () => {
    await expect(
        Effect.runPromise(
            loadInstances(
                {
                    a: { kind: "custom", settings: { path: "/one" } },
                    b: { kind: "custom", settings: { path: "/two" } },
                },
                [kind("///shared")]
            )
        )
    ).rejects.toThrow("both receive on the path /shared");
});

it("keeps default routes distinct when a path setting has another meaning", async () => {
    const loaded = await Effect.runPromise(
        loadInstances(
            {
                a: { kind: "custom", settings: { path: "/same" } },
                b: { kind: "custom", settings: { path: "/same" } },
            },
            [kind()]
        )
    );

    expect(loaded).toHaveLength(2);
});

it("ignores routes of disabled instances", async () => {
    const loaded = await Effect.runPromise(
        loadInstances(
            {
                a: { kind: "custom", settings: {} },
                b: { kind: "custom", enabled: false, settings: {} },
            },
            [kind("/shared")]
        )
    );

    expect(loaded).toHaveLength(2);
});

it("refuses host command names during Source discovery", async () => {
    const at = await sourceHome();
    at.plugin(
        'export default h => h.plugin({ commands: [h.command({ name: "help", description: "Help", run: () => h.Effect.promise(async () => {}) })] });'
    );
    const before = at.read();
    await expect(at.run("add", "teams", "ops")).rejects.toThrow(
        'command "help"'
    );
    expect(at.read()).toBe(before);
});
