// Test the pager's real route and sender without a running host or pager service.
import { loadPlugin, postSource, sendSource, run } from "@haumea/core/testing";
import { afterEach, expect, it, vi } from "vitest";

const settings = {
    secret: "test-secret",
    endpoint: "https://pager.test/replies",
};

const body = { id: "alert-1", room: "payments", text: "Latency is high." };

const request = {
    id: "oncall",
    headers: { "x-haumea-token": settings.secret },
};

const source = async () => {
    const plugin = await run(
        loadPlugin(new URL("./pager.mjs", import.meta.url))
    );

    const kind = plugin.sources[0];

    if (kind === undefined) throw new Error("The pager must add a Source.");

    return kind;
};

afterEach(() => vi.unstubAllGlobals());

it("starts a new instance with a secret reference and no admission authority", async () => {
    expect((await source()).setup?.("ONCALL")).toEqual({
        settings: {
            secret: "env:ONCALL_SECRET",
            endpoint: "https://pager.example/replies",
        },
        policy: { allowed: [], bots: [], admission: {} },
        people: false,
        next: "Send alerts to <route> with the x-haumea-token header.",
    });
});

it("admits an authenticated alert under its own Source identity", async () => {
    const result = await run(
        postSource(await source(), settings, body, request)
    );

    expect(result.status).toBe(202);
    expect(result.admitted).toHaveLength(1);
    expect(result.admitted[0]).toMatchObject({
        id: "oncall:alert-1",
        source: "oncall",
        threads: ["oncall:payments"],
        actor: { source: "oncall", human: false },
        channels: [{ source: "oncall", address: "payments" }],
    });
});

it("rejects a missing secret and a malformed alert without admitting either", async () => {
    const kind = await source();
    expect(await run(postSource(kind, settings, body))).toMatchObject({
        status: 401,
        admitted: [],
    });
    expect(
        await run(postSource(kind, settings, { text: "No room" }, request))
    ).toMatchObject({ status: 400, admitted: [] });
});

it("validates settings and lets a test choose the route path", async () => {
    const kind = await source();

    await expect(
        run(postSource(kind, { ...settings, secret: "" }, body))
    ).rejects.toThrow("has no secret");
    await expect(
        run(postSource(kind, { ...settings, endpoint: 7 }, body))
    ).rejects.toThrow("settings");
    expect(
        await run(
            postSource(kind, settings, body, { ...request, path: "/missing" })
        )
    ).toMatchObject({ status: 404, admitted: [] });
});

it("sends a reply with a stable receipt key and reports a provider failure", async () => {
    const sent = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status: 202 }));

    vi.stubGlobal("fetch", sent);
    const kind = await source();

    const message = {
        id: "reply-1",
        channel: { source: "oncall", address: "payments" },
        text: "Fixed.",
        purpose: "result",
    } as const;

    expect(await run(sendSource(kind, settings, message))).toEqual({
        success: true,
    });
    expect(sent).toHaveBeenCalledWith(settings.endpoint, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "x-haumea-token": settings.secret,
            "idempotency-key": "reply-1",
        },
        body: JSON.stringify({
            id: "reply-1",
            address: "payments",
            text: "Fixed.",
            purpose: "result",
        }),
    });
    sent.mockResolvedValue(new Response(null, { status: 503 }));
    expect(await run(sendSource(kind, settings, message))).toMatchObject({
        success: false,
        error: expect.stringContaining("Pager replied 503"),
    });
});
