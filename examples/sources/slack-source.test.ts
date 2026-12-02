// Check the setup recipe, which chat events become Triggers, and the reply sent through the webhook.
import { loadPlugin, postSource, sendSource, run } from "@haumea/core/testing";
import { afterEach, expect, it, vi } from "vitest";

const settings = {
    secret: "relay-secret",
    webhook: "https://hooks.test/services/T1/B1/token",
};

const request = { id: "chat", headers: { "x-haumea-token": settings.secret } };

const message = (fields: Record<string, string> = {}) => ({
    type: "event_callback",
    event: {
        type: "message",
        channel: "C1",
        user: "U7",
        text: "checkout is down",
        ts: "1700000000.000100",
        ...fields,
    },
});

const source = async () => {
    const plugin = await run(
        loadPlugin(new URL("./slack-source.mjs", import.meta.url))
    );

    const kind = plugin.sources[0];

    if (kind === undefined) throw new Error("Missing Source");

    return kind;
};

afterEach(() => vi.unstubAllGlobals());

it("starts with secret references and no admission authority", async () => {
    expect((await source()).setup?.("CHAT")).toMatchObject({
        settings: {
            secret: "env:CHAT_SECRET",
            webhook: "env:CHAT_WEBHOOK",
        },
        policy: { allowed: [], bots: [], admission: {} },
        people: true,
    });
});

it("turns a person's message into a Trigger in the Thread of its conversation", async () => {
    const kind = await source();

    expect(
        await run(postSource(kind, settings, message(), { id: "chat" }))
    ).toMatchObject({ status: 401, admitted: [] });

    const first = await run(postSource(kind, settings, message(), request));
    expect(first.status).toBe(202);
    expect(first.admitted).toMatchObject([
        {
            id: "chat:1700000000.000100",
            source: "chat",
            threads: ["chat:C1/1700000000.000100"],
            text: "checkout is down",
            actor: { id: "U7", human: true },
        },
    ]);

    const reply = await run(
        postSource(
            kind,
            settings,
            message({
                ts: "1700000000.000200",
                thread_ts: "1700000000.000100",
            }),
            request
        )
    );

    expect(reply.admitted[0]?.threads).toEqual(first.admitted[0]?.threads);
});

it("drops events that are no message of a person", async () => {
    const kind = await source();

    for (const body of [
        { type: "url_verification", challenge: "abc" },
        { event: { type: "reaction_added", user: "U7" } },
        { event: { type: "message", channel: "C1", bot_id: "B1", text: "x" } },
    ])
        expect(
            await run(postSource(kind, settings, body, request))
        ).toMatchObject({
            status: 202,
            admitted: [],
        });
});

it("answers in the thread through the webhook, and reports a failed send", async () => {
    const sent = vi.fn<typeof fetch>().mockResolvedValue(new Response("ok"));

    vi.stubGlobal("fetch", sent);
    const kind = await source();

    const reply = {
        id: "reply-1",
        channel: { source: "chat", address: "C1/1700000000.000100" },
        text: "Fixed.",
        purpose: "result",
    } as const;

    expect(await run(sendSource(kind, settings, reply))).toEqual({
        success: true,
    });
    expect(sent).toHaveBeenCalledWith(settings.webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
            text: "Fixed.",
            thread_ts: "1700000000.000100",
        }),
    });
    sent.mockResolvedValue(new Response(null, { status: 500 }));
    expect(await run(sendSource(kind, settings, reply))).toMatchObject({
        success: false,
        error: expect.stringContaining("The webhook answered 500"),
    });
});
