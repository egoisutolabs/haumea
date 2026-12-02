// The Effect plugin with typed settings: the entry is decoded before any part exists, the token is a secret that
// leaves every text, and a failed read is a typed error.
import { it } from "@effect/vitest";
import { callTool, fakeHttp, loadPlugin, runTool } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect } from "vitest";

const file = new URL("./configured-status.ts", import.meta.url);

const load = loadPlugin(file, {
    settings: {
        "configured-status": {
            endpoint: "https://status.example/health",
            token: "tok-SECRET-9",
        },
    },
    secrets: { STATUS_TOKEN: "tok-SECRET-9" },
});

it.effect(
    "reads the endpoint of its settings with the token as a bearer",
    () => {
        const http = fakeHttp(() => new Response("healthy"));

        return Effect.gen(function* () {
            const plugin = yield* load;

            expect(plugin.name).toBe("configured-status");
            expect(
                (yield* callTool(plugin, "configured_status", {})).text
            ).toBe("healthy");
            expect(http.requests).toEqual([
                "GET https://status.example/health",
            ]);
            expect(http.seen[0]?.headers["authorization"]).toBe(
                "Bearer tok-SECRET-9"
            );
        }).pipe(Effect.provide(http.layer));
    }
);

it.effect(
    "answers its typed error for a refused read, without the token in any text",
    () => {
        const http = fakeHttp(
            () => new Response("no: tok-SECRET-9", { status: 503 })
        );

        return Effect.gen(function* () {
            const plugin = yield* load;

            const failure = yield* runTool(
                plugin,
                "configured_status",
                {}
            ).pipe(Effect.flip);

            expect(failure._tag).toBe("StatusFailed");
            expect(
                yield* callTool(plugin, "configured_status", {})
            ).toMatchObject({
                isError: true,
                text: "Status request failed: 503",
            });
        }).pipe(Effect.provide(http.layer));
    }
);

it.effect(
    "refuses an entry that does not fit the settings, before any part is built",
    () =>
        Effect.gen(function* () {
            const failure = yield* loadPlugin(file, {
                settings: { "configured-status": { endpoint: 7 } },
            }).pipe(Effect.flip);

            expect(failure.message).toContain(
                "pluginSettings.configured-status.endpoint"
            );
            expect(failure.message).toContain(
                "pluginSettings.configured-status.token"
            );
        })
);
