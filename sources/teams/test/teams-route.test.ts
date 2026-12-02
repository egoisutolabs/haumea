// Tests of the Teams route: a request is read only when its Bot Framework token verifies against the signing keys,
// for this bot, in time, and for the service URL the activity names.
import { createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { Effect, Layer, Option, Result } from "effect";
import { HttpClient, HttpClientResponse, HttpRouter } from "effect/http";
import { describe, expect, it } from "vitest";
import type { Trigger } from "@haumea/core/plugin";
import type { OutboundMessage } from "@haumea/core/plugin";
import { collectingInbox } from "@haumea/core/plugin";
import { TeamsKind } from "../src/index.ts";

const settings = {
    appId: "bot-app-id",
    appPassword: "unused",
    tenantId: "tenant",
    observedRows: ["19:ops@thread.tacv2"],
};

const SERVICE_URL = "https://smba.example/amer/";

const activity = {
    type: "message",
    id: "1700",
    serviceUrl: SERVICE_URL,
    from: { id: "29:alice", name: "Alice", aadObjectId: "aad-alice" },
    recipient: { id: "28:bot" },
    conversation: {
        id: "19:ops@thread.tacv2;messageid=1700",
        conversationType: "channel",
        tenantId: "tenant",
    },
    text: "<at>haumea</at> why is checkout slow?",
    entities: [{ type: "mention", mentioned: { id: "28:bot" } }],
    channelData: { channel: { id: "19:ops@thread.tacv2" } },
};

const microsoft = generateKeyPairSync("rsa", { modulusLength: 2048 });
const attacker = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KEY_ID = "bot-framework-key-1";

const encode = (value: Record<string, string | number>): string =>
    Buffer.from(JSON.stringify(value)).toString("base64url");

/** A token as the Bot Connector signs it. `claims` and `header` change single parts of it. */
const token = (
    claims: Record<string, string | number> = {},
    key: KeyObject = microsoft.privateKey,
    header: Record<string, string> = {}
): string => {
    const now = Math.floor(Date.now() / 1000);

    const signed = `${encode({ alg: "RS256", typ: "JWT", kid: KEY_ID, ...header })}.${encode(
        {
            iss: "https://api.botframework.com",
            aud: settings.appId,
            serviceUrl: SERVICE_URL,
            iat: now,
            nbf: now - 10,
            exp: now + 600,
            ...claims,
        }
    )}`;

    return `${signed}.${createSign("RSA-SHA256").update(signed).sign(key, "base64url")}`;
};

/** The key endpoint of the Bot Framework: it serves Microsoft's public key, and nothing else is reachable. */
const keys = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
        Effect.succeed(
            HttpClientResponse.fromWeb(
                request,
                request.url.includes("login.botframework.com")
                    ? new Response(
                          JSON.stringify({
                              keys: [
                                  {
                                      ...microsoft.publicKey.export({
                                          format: "jwk",
                                      }),
                                      kid: KEY_ID,
                                      use: "sig",
                                      alg: "RS256",
                                  },
                              ],
                          }),
                          { headers: { "content-type": "application/json" } }
                      )
                    : new Response("", { status: 404 })
            )
        )
    )
);

/** The body of the last answer, for the tests of what a refused sender is told. */
let lastBody = "";

const post = async (
    authorization: string | undefined,
    body: string = JSON.stringify(activity)
): Promise<{ status: number; admitted: ReadonlyArray<string> }> => {
    const admitted: Array<Trigger> = [];
    const loaded = await Effect.runPromise(TeamsKind.load("teams", settings));
    const routes = Option.getOrThrow(Option.fromNullishOr(loaded.routes));

    const { handler, dispose } = HttpRouter.toWebHandler(
        routes.pipe(
            Layer.provide(Layer.mergeAll(collectingInbox(admitted), keys))
        ),
        { disableLogger: true }
    );

    const headers = new Headers({ "content-type": "application/json" });

    if (authorization !== undefined)
        headers.set("authorization", authorization);

    const response = await handler(
        new Request("http://haumea/sources/teams", {
            method: "POST",
            headers,
            body,
        })
    );

    lastBody = await response.text();

    await dispose();

    return { status: response.status, admitted: admitted.map((t) => t.id) };
};

describe("Teams route", () => {
    it("stores an activity whose token the Bot Framework signed for this bot, before it answers 202", async () => {
        const result = await post(`Bearer ${token()}`);

        expect(result.status).toBe(202);
        expect(result.admitted).toHaveLength(1);
    });

    it("refuses a request with no token, and one signed with a key that is not Microsoft's", async () => {
        expect(await post(undefined)).toEqual({ status: 401, admitted: [] });
        expect(await post("Bearer not-a-token")).toEqual({
            status: 401,
            admitted: [],
        });
        expect(await post(`Bearer ${token({}, attacker.privateKey)}`)).toEqual({
            status: 401,
            admitted: [],
        });
    });

    it("tells a refused sender one general sentence as JSON, and never which part of the token was wrong", async () => {
        const secret =
            '{"error":"The request did not carry the right secret."}';

        await post(undefined);
        expect(lastBody).toBe(secret);

        await post(`Bearer ${token({ aud: "another-bot" })}`);
        expect(lastBody).toBe(secret);

        await post(
            `Bearer ${token({ serviceUrl: "https://smba.other/emea/" })}`
        );
        expect(lastBody).toBe(secret);

        expect(await post(`Bearer ${token()}`, "not json")).toEqual({
            status: 400,
            admitted: [],
        });
        expect(lastBody).toBe('{"error":"The body is not JSON."}');
    });

    it("refuses a token for another bot, from another issuer, or past its time", async () => {
        const past = Math.floor(Date.now() / 1000) - 3600;

        for (const claims of [
            { aud: "another-bot" },
            { iss: "https://evil.example" },
            { exp: past, nbf: past - 600, iat: past - 600 },
        ]) {
            expect(await post(`Bearer ${token(claims)}`)).toEqual({
                status: 401,
                admitted: [],
            });
        }
    });

    it("refuses a token that names no algorithm, and one made for another service URL", async () => {
        const unsigned = `${token({}, microsoft.privateKey, { alg: "none" }).split(".").slice(0, 2).join(".")}.`;

        expect(await post(`Bearer ${unsigned}`)).toEqual({
            status: 401,
            admitted: [],
        });
        // A real token of another tenant's conversation cannot carry an activity that claims this service URL.
        expect(
            await post(
                `Bearer ${token({ serviceUrl: "https://smba.other/emea/" })}`
            )
        ).toEqual({ status: 401, admitted: [] });
    });
});

interface Sent {
    readonly url: string;
    readonly authorization: string;
    readonly body: string;
}

/** Microsoft's token endpoint and the Bot Connector: each request is recorded; a reply gets `replyStatus`. */
const connector = (sent: Array<Sent>, replyStatus: number) =>
    Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
            Effect.sync(() => {
                sent.push({
                    url: request.url,
                    authorization: request.headers["authorization"] ?? "",
                    body:
                        "body" in request.body &&
                        request.body.body instanceof Uint8Array
                            ? new TextDecoder().decode(request.body.body)
                            : "",
                });

                return HttpClientResponse.fromWeb(
                    request,
                    request.url.includes("login.microsoftonline.com")
                        ? new Response(
                              JSON.stringify({
                                  access_token: "bot-token",
                                  expires_in: 3600,
                              }),
                              {
                                  headers: {
                                      "content-type": "application/json",
                                  },
                              }
                          )
                        : new Response("{}", { status: replyStatus })
                );
            })
        )
    );

const reply: OutboundMessage = {
    id: "k-1:report1:0",
    channel: {
        source: "teams",
        address: `${SERVICE_URL}\n19:ops@thread.tacv2;messageid=1700`,
    },
    text: "Checkout is fine.",
    purpose: "result",
    ticketId: "k-1",
};

/** Send messages through the Teams sender against the fake Connector. Answers each outcome and what was sent. */
const send = async (
    messages: ReadonlyArray<OutboundMessage>,
    replyStatus = 201
) => {
    const sent: Array<Sent> = [];

    const outcomes = await Effect.runPromise(
        Effect.gen(function* () {
            const loaded = yield* TeamsKind.load("teams", settings);

            const sender = yield* Option.getOrThrow(
                Option.fromNullishOr(loaded.channel)
            );

            return yield* Effect.forEach(messages, (message) =>
                Effect.result(sender.send(message))
            );
        }).pipe(Effect.provide(connector(sent, replyStatus)), Effect.scoped)
    );

    return { outcomes, sent };
};

describe("Teams sender", () => {
    it("posts a reply into the conversation with the bot's token, and gets that token one time", async () => {
        const { outcomes, sent } = await send([reply, reply]);

        expect(outcomes.every(Result.isSuccess)).toBe(true);
        expect(sent.map((request) => request.url)).toEqual([
            "https://login.microsoftonline.com/tenant/oauth2/v2.0/token",
            "https://smba.example/amer/v3/conversations/19%3Aops%40thread.tacv2%3Bmessageid%3D1700/activities",
            "https://smba.example/amer/v3/conversations/19%3Aops%40thread.tacv2%3Bmessageid%3D1700/activities",
        ]);
        expect(sent[1]?.authorization).toBe("Bearer bot-token");
        expect(JSON.parse(sent[1]?.body ?? "{}")).toEqual({
            type: "message",
            text: "Checkout is fine.",
            textFormat: "markdown",
        });
    });

    it("sends an approval as a card whose two buttons carry the approval's id", async () => {
        const { sent } = await send([
            { ...reply, purpose: "approval", approvalId: "k-1:c1" },
        ]);

        expect(sent[1]?.body).toContain('"haumeaApproval":"k-1:c1"');
        expect(sent[1]?.body).toContain('"verdict":"approve"');
        expect(sent[1]?.body).toContain('"verdict":"deny"');
    });

    it("marks a message that Teams refuses, so it parks; a rate limit or a server error is tried again", async () => {
        const rejected = async (status: number) => {
            const { outcomes } = await send([reply], status);
            const [outcome] = outcomes;

            return outcome !== undefined && Result.isFailure(outcome)
                ? outcome.failure.rejected
                : undefined;
        };

        expect(await rejected(400)).toBe(true);
        expect(await rejected(413)).toBe(true);
        expect(await rejected(429)).toBe(false);
        expect(await rejected(408)).toBe(false);
        expect(await rejected(503)).toBe(false);
    });
});
