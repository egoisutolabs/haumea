// The shared client as a Layer: one session for two reads, closed by its finalizer; and a fake client Layer in
// place of the real one.
import { it } from "@effect/vitest";
import {
    callTool,
    fakeHttp,
    loadPlugin,
    run,
    runTicket,
    startPlugin,
} from "@haumea/core/testing";
import { Effect, Exit, Layer, Scope } from "effect";
import { afterEach, expect, vi } from "vitest";
import { StatusClient } from "./shared-client.ts";

const file = new URL("./shared-client.ts", import.meta.url);

afterEach(() => vi.unstubAllGlobals());

it.effect(
    "opens one session for two reads and closes it when the plugin's scope closes",
    () => {
        // The host's client for the whole test: the Layer, the reads and the finalizer use it.
        const http = fakeHttp(
            (request) =>
                new Response(
                    request.method === "POST" ? "session-1" : "healthy"
                )
        );

        return Effect.gen(function* () {
            const plugin = yield* loadPlugin(file);
            const scope = yield* Scope.make();

            yield* startPlugin(plugin).pipe(Scope.provide(scope));

            for (const _ of [1, 2])
                expect(
                    (yield* callTool(plugin, "shared_status", {})).text
                ).toBe("healthy");

            yield* Scope.close(scope, Exit.void);

            expect(http.requests).toEqual([
                "POST https://client.example/sessions",
                "GET https://client.example/sessions/session-1",
                "GET https://client.example/sessions/session-1",
                "DELETE https://client.example/sessions/session-1",
            ]);
        }).pipe(Effect.provide(http.layer));
    }
);

it.effect(
    "reads through a fake client Layer, and the real session is never opened",
    () =>
        Effect.gen(function* () {
            const plugin = yield* loadPlugin(file);

            yield* startPlugin(plugin, {
                layer: Layer.succeed(StatusClient, {
                    read: Effect.succeed("fake: healthy"),
                }),
            });

            expect((yield* callTool(plugin, "shared_status", {})).text).toBe(
                "fake: healthy"
            );
        })
);

it("opens one client for two reads and closes it after the Ticket finishes", async () => {
    const requests: Array<string> = [];

    vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async (url, options) => {
            requests.push(`${options?.method ?? "GET"} ${String(url)}`);

            return new Response(
                options?.method === "POST" ? "session-1" : "healthy"
            );
        })
    );

    const result = await run(
        runTicket({
            plugin: file,
            policy: { tools: [{ tool: "shared_status", tier: "read" }] },
            turns: [
                { calls: [{ id: "first", tool: "shared_status", args: {} }] },
                { calls: [{ id: "second", tool: "shared_status", args: {} }] },
                { report: { state: "blocked", text: "Read twice." } },
            ],
        })
    );

    expect(result.calls).toHaveLength(2);
    expect(requests).toEqual([
        "POST https://client.example/sessions",
        "GET https://client.example/sessions/session-1",
        "GET https://client.example/sessions/session-1",
        "DELETE https://client.example/sessions/session-1",
    ]);
});
