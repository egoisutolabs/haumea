// Tests that declared paths are served and that the CLI reads them from each loaded Source.
import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { expect, it } from "vitest";
import { sourcePosted } from "@haumea/core/plugins/testing/source.ts";
import { defineSource } from "@haumea/core/sources/kind.ts";
import { routeOf } from "../../src/cli/source.ts";
import { BUNDLED } from "../../src/bundled.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";

it("advertises a custom kind's declared route instead of its unrelated path setting", async () => {
    const kind = defineSource({
        kind: "custom",
        description: "Custom",
        settings: Schema.Record(Schema.String, Schema.Json),
        make: () => ({
            route: "///actual/inbox",
            routes: HttpRouter.add(
                "POST",
                "/actual/inbox",
                HttpServerResponse.empty({ status: 202 })
            ),
            scope: () => ({ listened: true, observed: true }),
            notes: "Custom",
        }),
    });

    const settings = { path: "/unrelated" };
    const path = await routeOf(kind, "ops", settings);
    expect(path).toBe("/actual/inbox");

    if (path === undefined) throw new Error("Missing HTTP route");
    expect(
        (
            await Effect.runPromise(
                sourcePosted(kind, settings, {}, { id: "ops", path })
            )
        ).status
    ).toBe(202);
});

it("advertises the default for a kind with routes but no declared route", async () => {
    const kind = defineSource({
        kind: "custom",
        description: "Custom",
        settings: Schema.Record(Schema.String, Schema.Json),
        make: ({ id }) => ({
            routes: HttpRouter.add(
                "POST",
                `/sources/${id}`,
                HttpServerResponse.empty({ status: 202 })
            ),
            scope: () => ({ listened: true, observed: true }),
            notes: "Custom",
        }),
    });

    expect(await routeOf(kind, "ops", { path: "/unrelated" })).toBe(
        "/sources/ops"
    );
});

it.each(["teams", "github", "datadog", "webhook"])(
    "declares the default and custom paths served by %s",
    async (name) => {
        const plugins = await Effect.runPromise(
            loadPlugins({ files: [], bundled: BUNDLED })
        );

        const kind = plugins
            .flatMap((plugin) => plugin.sources)
            .find((source) => source.kind === name);

        const setup = kind?.setup?.("OPS");

        if (kind === undefined || setup === undefined)
            throw new Error("Missing kind setup");
        expect(
            (await Effect.runPromise(kind.load("ops", setup.settings))).route
        ).toBe("/sources/ops");
        const settings = { ...setup.settings, path: "///custom/inbox" };
        const loaded = await Effect.runPromise(kind.load("ops", settings));
        expect(loaded.route).toBe("/custom/inbox");
        const path = await routeOf(kind, "ops", settings);

        if (path === undefined) throw new Error("Missing HTTP route");
        expect(
            (
                await Effect.runPromise(
                    sourcePosted(kind, settings, {}, { id: "ops", path })
                )
            ).status
        ).toBe(401);
    }
);
