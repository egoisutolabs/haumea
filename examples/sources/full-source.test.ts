// Owns the signed Source's admission, identity, binding and delivery examples.
import { createHmac } from "node:crypto";
import { loadPlugin, postSource, sendSource, run } from "@haumea/core/testing";
import { Effect, type Schema } from "effect";
import { afterEach, expect, it, vi } from "vitest";

const settings = {
    secret: "signing-key",
    endpoint: "https://cases.test/replies",
};

const body = { id: "event-7", case: "42", text: "Investigate the failure." };

const signature = (value: Schema.Json) =>
    createHmac("sha256", settings.secret)
        .update(JSON.stringify(value))
        .digest("hex");

const request = {
    id: "ops",
    path: "/hooks/ops/cases",
    headers: { "x-case-signature": signature(body) },
};

const source = async () => {
    const plugin = await run(
        loadPlugin(new URL("./full-source/index.ts", import.meta.url))
    );

    const kind = plugin.sources[0];

    if (kind === undefined) throw new Error("The example must add a Source.");

    return kind;
};

afterEach(() => vi.unstubAllGlobals());

it("checks the raw-body signature before admitting an event at its own route", async () => {
    const kind = await source();
    expect(
        await run(postSource(kind, settings, body, { ...request, headers: {} }))
    ).toMatchObject({
        status: 401,
        body: { error: "The request did not carry the right secret." },
        admitted: [],
    });
    expect(
        await run(
            postSource(kind, settings, { ...body, text: "Changed" }, request)
        )
    ).toMatchObject({ status: 401, admitted: [] });
    expect(
        await run(
            postSource(kind, settings, body, {
                ...request,
                path: "/sources/ops",
            })
        )
    ).toMatchObject({ status: 404, admitted: [] });
    const result = await run(postSource(kind, settings, body, request));
    expect(result.status).toBe(202);
    expect(result.admitted).toHaveLength(1);
    expect(result.admitted[0]).toMatchObject({
        id: "ops:event-7",
        source: "ops",
        threads: ["ops:case:42"],
        actor: { source: "ops", human: false },
        channels: [{ source: "ops", address: "42" }],
    });
    const loaded = await Effect.runPromise(kind.load("ops", settings));
    const trigger = result.admitted[0];

    if (trigger === undefined) throw new Error("Expected an admitted Trigger.");
    expect(loaded.binds?.(trigger)).toBe("ops:case:42");
    expect(loaded.binds?.({ ...trigger, source: "other" })).toBeUndefined();
    expect(loaded.scope("cases")).toEqual({ listened: true, observed: false });
});

it("rejects malformed signed events and missing settings", async () => {
    const kind = await source();
    const invalid = { id: "event-8" };
    expect(
        await run(
            postSource(kind, settings, invalid, {
                ...request,
                headers: { "x-case-signature": signature(invalid) },
            })
        )
    ).toMatchObject({
        status: 400,
        body: { error: "The body is not JSON." },
        admitted: [],
    });
    await expect(
        run(postSource(kind, { ...settings, secret: "" }, body, request))
    ).rejects.toThrow("settings");
});

it("keeps receipt identity on delivery and reports a failed send", async () => {
    const sent = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status: 202 }));

    vi.stubGlobal("fetch", sent);

    const message = {
        id: "receipt-1",
        channel: { source: "ops", address: "42" },
        text: "Resolved.",
        purpose: "result",
    } as const;

    const kind = await source();
    expect(await run(sendSource(kind, settings, message))).toEqual({
        success: true,
    });
    expect(sent).toHaveBeenCalledWith(
        settings.endpoint,
        expect.objectContaining({
            headers: expect.objectContaining({
                "idempotency-key": "receipt-1",
            }),
            body: JSON.stringify({ case: "42", text: "Resolved." }),
        })
    );
    sent.mockResolvedValue(new Response(null, { status: 503 }));
    expect(await run(sendSource(kind, settings, message))).toMatchObject({
        success: false,
        error: expect.stringContaining("503"),
    });
});
