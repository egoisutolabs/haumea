// The Chatter Source: the signature over exact bytes, the challenge, a message, a closed
// thread, and a reply through the host's HTTP client.
import { createHmac } from "node:crypto";
import { it } from "@effect/vitest";
import {
    fakeHttp,
    loadPlugin,
    postSource,
    sendSource,
    sourceInstance,
} from "@haumea/core/testing";
import { Clock, Effect, type Schema } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, vi } from "vitest";

const settings = {
    signingSecret: "sign-key",
    token: "tok-SUPERSECRET-123",
    botUserId: "UBOT",
    apiUrl: "https://chatter.test",
};

const source = Effect.gen(function* () {
    const plugin = yield* loadPlugin(
        new URL("./chatter-source.ts", import.meta.url),
        { secrets: { TEAM_TOKEN: settings.token } }
    );

    const [kind] = plugin.sources;

    return kind ?? (yield* Effect.die(new Error("Missing Source")));
});

// The route reads the time from the test's clock: `postSource` runs it in the test's fiber. So the
// stamp of a request is taken from that clock too, and an old request is one the clock has moved away from.
const seconds = Effect.map(Clock.currentTimeMillis, (now) =>
    String(Math.floor(now / 1000))
);

/** Post `body` as Chatter does: signed over its exact text, with the timestamp. */
const post = (
    body: Readonly<Record<string, Schema.Json>>,
    sent: { timestamp?: string; secret?: string } = {}
) =>
    Effect.gen(function* () {
        const rawBody = JSON.stringify(body, null, 2);
        const timestamp = sent.timestamp ?? (yield* seconds);

        const signature = createHmac(
            "sha256",
            sent.secret ?? settings.signingSecret
        )
            .update(`${timestamp}:${rawBody}`)
            .digest("hex");

        return yield* postSource(yield* source, settings, undefined, {
            id: "team",
            rawBody,
            headers: {
                "x-chatter-timestamp": timestamp,
                "x-chatter-signature": `v1=${signature}`,
            },
        });
    });

const message = {
    type: "message",
    event_id: "E1",
    channel: "C1",
    user: { id: "U1", name: "Ann" },
    text: "restart checkout",
    mentions_bot: true,
};

afterEach(() => vi.unstubAllGlobals());

it.effect(
    "refuses a wrong signature and an old request, in general words",
    () =>
        Effect.gen(function* () {
            const wrong = yield* post(message, { secret: "another-key" });

            expect(wrong.status).toBe(401);
            expect(wrong.admitted).toEqual([]);

            // A request signed now, and delivered fifteen minutes later on the test's clock: no real wait.
            const stamped = yield* seconds;

            yield* TestClock.adjust("15 minutes");

            const old = yield* post(message, { timestamp: stamped });

            expect(old).toMatchObject({
                status: 401,
                body: {
                    error: "The timestamp of the request is more than 300 seconds from now.",
                },
            });

            // The same stamp was fine while the clock had not moved: the refusal is the time, not the signature.
            expect(
                (yield* post(message, { timestamp: yield* seconds })).status
            ).toBe(202);
        })
);

it.effect(
    "answers the URL challenge, admits a message, and reports a closed thread",
    () =>
        Effect.gen(function* () {
            const challenge = yield* post({
                type: "url_verification",
                challenge: "abc",
            });

            expect(challenge).toMatchObject({
                status: 200,
                body: { challenge: "abc" },
            });

            const taken = yield* post(message);

            expect(taken.status).toBe(202);
            expect(taken.warnings).toEqual([]);
            expect(taken.admitted).toMatchObject([
                { text: "restart checkout", source: "team" },
            ]);

            const closed = yield* post({
                ...message,
                type: "thread_archived",
                thread_ts: "T9",
            });

            expect(closed.closed).toMatchObject([{ threadKey: "team:C1/T9" }]);

            // A body that is no Chatter event is dropped.
            expect((yield* post({ type: "unknown" })).admitted).toEqual([]);
        })
);

it.effect(
    "sends a reply with the token, parks a deleted channel, and fails for a server error",
    () =>
        Effect.gen(function* () {
            const statuses = [200, 404, 500];
            const sent: Array<string | null> = [];

            vi.stubGlobal(
                "fetch",
                vi.fn<typeof fetch>(async (_url, options) => {
                    sent.push(
                        new Headers(options?.headers).get("authorization")
                    );

                    return new Response(null, {
                        status: statuses.shift() ?? 200,
                    });
                })
            );

            const reply = {
                id: "o1",
                channel: { source: "team", address: "C1/T9" },
                text: "Done.",
                purpose: "result" as const,
            };

            const kind = yield* source;

            expect(yield* sendSource(kind, settings, reply)).toEqual({
                success: true,
            });
            expect(sent).toEqual(["Bearer tok-SUPERSECRET-123"]);
            expect(yield* sendSource(kind, settings, reply)).toMatchObject({
                success: false,
                retry: false,
            });

            const failed = yield* sendSource(kind, settings, reply);

            expect(failed).toMatchObject({ success: false });
            expect(JSON.stringify(failed)).not.toContain("SUPERSECRET");
        })
);

it.effect(
    "draws Approve and Deny for an approval, and the click comes back as its answer",
    () =>
        Effect.gen(function* () {
            // The kit's stand-in for the host's HTTP client keeps each request.
            const http = fakeHttp(() => new Response("ok"));

            expect(
                yield* sendSource(yield* source, settings, {
                    id: "T1:call-1:0",
                    channel: { source: "team", address: "C123/1700.1" },
                    text: "Approval needed for **Restart checkout**.",
                    purpose: "approval",
                    approvalId: "T1:call-1",
                    approval: { tool: "restart", summary: "service=checkout" },
                }).pipe(Effect.provide(http.layer))
            ).toEqual({ success: true });

            const body = http.seen[0]?.body;

            const posted: unknown = JSON.parse(
                body?._tag === "Uint8Array"
                    ? new TextDecoder().decode(body.body)
                    : "{}"
            );

            // The kind has buttons: the host adds no "Reply `approve <id>`" text.
            expect(JSON.stringify(posted)).not.toContain("Reply `approve");
            expect(posted).toMatchObject({
                channel: "C123",
                thread_ts: "1700.1",
                buttons: [
                    { label: "Approve", action: "approve", value: "T1:call-1" },
                    { label: "Deny", action: "deny", value: "T1:call-1" },
                ],
            });

            const click = yield* post({
                type: "interaction",
                event_id: "i1",
                channel: "C123",
                thread_ts: "1700.1",
                user: { id: "U1", name: "Ana" },
                action: "approve",
                value: "T1:call-1",
            });

            expect(click.approvals).toEqual([
                {
                    id: "T1:call-1",
                    verdict: "approve",
                    actor: {
                        source: "team",
                        id: "U1",
                        human: true,
                        name: "Ana",
                    },
                },
            ]);
            expect(
                (yield* sourceInstance(yield* source, settings)).buttons
            ).toBe(true);
        })
);
