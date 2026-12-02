// A provider signs its requests: the ready checks accept the right request and refuse every other one.
import { createHmac } from "node:crypto";
import { Effect } from "effect";
import { expect, it } from "vitest";
import {
    hmac,
    sharedSecret,
    signatureMatches,
    type PluginRequest,
} from "../../src/plugin.ts";

const settings = { signingSecret: "sign-key" };
const receivedAt = "2026-12-01T10:00:00.000Z";
const now = Math.floor(Date.parse(receivedAt) / 1000);

const sign = (secret: string, timestamp: number | string, raw: string) =>
    `v1=${createHmac("sha256", secret).update(`${timestamp}:${raw}`).digest("hex")}`;

const request = (
    rawBody: string,
    headers: Record<string, string>
): PluginRequest => ({
    method: "POST",
    path: "/sources/team",
    query: {},
    headers,
    rawBody,
    body: undefined,
    receivedAt,
});

const check = hmac<typeof settings>({
    algorithm: "sha256",
    secret: (given) => given.signingSecret,
    payload: (given) => `${given.headers["x-timestamp"]}:${given.rawBody}`,
    signature: (given) => given.headers["x-signature"],
    prefix: "v1=",
    timestamp: (given) => given.headers["x-timestamp"],
});

/** The verdict of the check: it is an Effect that needs nothing, so a test runs it at once. */
const verify = (given: PluginRequest, with_: typeof settings) =>
    Effect.runSync(check(given, with_));

const signed = (
    raw: string,
    timestamp: number | string = now,
    secret = "sign-key"
) =>
    request(raw, {
        "x-timestamp": String(timestamp),
        "x-signature": sign(secret, timestamp, raw),
    });

it("accepts a request that the provider signed over the exact body", () => {
    expect(verify(signed('{"a": 1}'), settings)).toBe(true);
});

it("refuses a wrong signature, a changed body and a missing signature, and says why without the secret", () => {
    const other = verify(signed("{}", now, "other-key"), settings);

    const changed = verify(
        { ...signed('{"a":1}'), rawBody: '{"a": 1}' },
        settings
    );

    const missing = verify(
        request("{}", { "x-timestamp": String(now) }),
        settings
    );

    expect(other).toBe("The signature does not match.");
    expect(changed).toBe("The signature does not match.");
    expect(missing).toBe("The request has no signature.");
    expect(`${other}${changed}${missing}`).not.toContain("sign-key");
});

it("refuses a replay: a rightly signed request outside the window, or without a timestamp", () => {
    expect(verify(signed("{}", now - 301), settings)).toBe(
        "The timestamp of the request is more than 300 seconds from now."
    );
    expect(verify(signed("{}", now + 301), settings)).toMatch(/300 seconds/);
    expect(verify(signed("{}", now - 299), settings)).toBe(true);
    expect(verify(signed("{}", "soon"), settings)).toBe(
        "The request has no timestamp."
    );
});

it("uses the window the kind names", () => {
    const short = hmac({
        algorithm: "sha256",
        secret: "sign-key",
        payload: (given) => `${given.headers["x-timestamp"]}:${given.rawBody}`,
        signature: (given) => given.headers["x-signature"],
        prefix: "v1=",
        timestamp: (given) => given.headers["x-timestamp"],
        maxAgeSeconds: 10,
    });

    expect(Effect.runSync(short(signed("{}", now - 11), undefined))).toMatch(
        /10 seconds/
    );
    expect(Effect.runSync(short(signed("{}", now - 9), undefined))).toBe(true);
});

it("compares a signature of another length, a base64 digest, and never matches an empty secret", () => {
    const base = { algorithm: "sha256", payload: "body" } as const;
    const hex = createHmac("sha256", "s").update("body").digest("hex");
    const base64 = createHmac("sha256", "s").update("body").digest("base64");

    expect(signatureMatches({ ...base, secret: "s", signature: hex })).toBe(
        true
    );
    expect(
        signatureMatches({ ...base, secret: "s", signature: hex.slice(1) })
    ).toBe(false);
    expect(
        signatureMatches({ ...base, secret: "s", signature: `${hex}0` })
    ).toBe(false);
    expect(
        signatureMatches({
            ...base,
            secret: "s",
            signature: base64,
            encoding: "base64",
        })
    ).toBe(true);
    expect(
        signatureMatches({
            ...base,
            secret: "",
            signature: createHmac("sha256", "").update("body").digest("hex"),
        })
    ).toBe(false);
});

it("checks a shared secret in a header of the kind's own name, whatever its case", () => {
    const secret = sharedSecret<{ token: string }>({
        header: "X-Relay-Token",
        secret: (given) => given.token,
    });

    const check = (given: PluginRequest, with_: { token: string }) =>
        Effect.runSync(secret(given, with_));

    expect(
        check(request("", { "x-relay-token": "abc" }), { token: "abc" })
    ).toBe(true);
    expect(
        check(request("", { "x-relay-token": "abd" }), { token: "abc" })
    ).toBe("The header x-relay-token is missing or does not match.");
    expect(check(request("", {}), { token: "abc" })).not.toBe(true);
    expect(check(request("", { "x-relay-token": "" }), { token: "" })).not.toBe(
        true
    );
});
