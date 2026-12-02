// Tests of the public port's 404: a path that no Source has answers one sentence as JSON, and takes no route of a
// Source or a probe.
import { Layer, Schema } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { expect, it } from "vitest";
import { HaumeaConfig } from "../../src/app/config.ts";
import { HaumeaConfigSchema } from "../../src/app/config/schema.ts";
import { HealthBoard } from "../../src/core/health.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import { Health } from "../../src/health-route.ts";
import { collectingInbox } from "../../src/sources/inbox.ts";
import { defineSource } from "../../src/sources/kind.ts";
import {
    PluginKinds,
    SourceRoutes,
    Sources,
} from "../../src/sources/registry.ts";
import { webhookRoutes } from "../../src/sources/secret-route.ts";

const Relay = defineSource({
    kind: "relay",
    description: "A relay.",
    settings: Schema.Struct({ secret: Schema.String }),
    make: (instance) => ({
        routes: webhookRoutes(
            instance,
            (settings) => settings.secret,
            "x-haumea-token",
            (_body, at, id) => ({
                id: `${instance.id}:${id}`,
                source: instance.id,
                threads: [`${instance.id}:t`],
                actor: { source: instance.id, id: "", human: false, name: "r" },
                scope: { row: "events", observed: true },
                text: "hi",
                channels: [],
                at,
            }),
            undefined
        ),
        scope: () => ({ listened: true, observed: true }),
        notes: "",
    }),
});

const ask = async (
    path: string,
    init: RequestInit = {}
): Promise<{ status: number; body: string; admitted: number }> => {
    const admitted: Array<Trigger> = [];

    const config = Layer.succeed(
        HaumeaConfig,
        Schema.decodeUnknownSync(HaumeaConfigSchema)({
            models: { url: "u", apiKey: "k", worker: "w", assessor: "a" },
            sources: { ci: { kind: "relay", settings: { secret: "s3cret" } } },
            policy: { mode: "off", rules: [], sources: {}, tools: [] },
        })
    );

    const { handler, dispose } = HttpRouter.toWebHandler(
        Layer.mergeAll(SourceRoutes, Health).pipe(
            Layer.provide(Sources.layer),
            Layer.provide(
                Layer.mergeAll(
                    config,
                    Layer.succeed(PluginKinds, [Relay]),
                    collectingInbox(admitted),
                    FetchHttpClient.layer
                )
            ),
            Layer.provideMerge(HealthBoard.layer)
        ),
        { disableLogger: true }
    );

    const response = await handler(new Request(`http://haumea${path}`, init));
    const body = await response.text();

    await dispose();

    return { status: response.status, body, admitted: admitted.length };
};

const post = (headers: Record<string, string>, body: string): RequestInit => ({
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
});

it("answers 404 with one sentence for a path, or a method, that no Source has", async () => {
    const told = '{"error":"No Source receives on this path."}';

    expect(
        await ask("/sources/nobody", post({ "x-haumea-token": "s3cret" }, "{}"))
    ).toEqual({ status: 404, body: told, admitted: 0 });
    expect(await ask("/")).toMatchObject({ status: 404, body: told });
    expect(await ask("/sources/ci")).toMatchObject({ status: 404, body: told });
});

it("keeps the routes of a Source and of the probes in front of the 404", async () => {
    expect(
        await ask("/sources/ci", post({ "x-haumea-token": "s3cret" }, "{}"))
    ).toMatchObject({ status: 202, admitted: 1 });
    expect(await ask("/health")).toMatchObject({ status: 200, body: "ok" });
});

it("tells a sender of a shared-secret route the same short sentences as every kind", async () => {
    expect(await ask("/sources/ci", post({}, "{}"))).toEqual({
        status: 401,
        body: '{"error":"The request did not carry the right secret."}',
        admitted: 0,
    });
    expect(
        await ask("/sources/ci", post({ "x-haumea-token": "s3cret" }, "a=b"))
    ).toEqual({
        status: 400,
        body: '{"error":"The body is not JSON."}',
        admitted: 0,
    });
});
