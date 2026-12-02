// Owns how a simple Source checks who sent a request: the request as plain values, the answer of a check,
// and ready checks for the two common schemes, a signature (HMAC) over the body and a shared secret in a header.
import { createHmac } from "node:crypto";
import { Effect, type Schema } from "effect";
import { sameSecret } from "../../sources/secret-route.ts";
import type { Work } from "../work.ts";

/** One received request, as plain values. */
export interface PluginRequest {
    readonly method: string;
    /** The path without the query, such as `/sources/team`. */
    readonly path: string;
    /** The query of the address, such as `{ challenge: "abc" }` for `?challenge=abc`. */
    readonly query: Readonly<Record<string, string>>;
    /** The headers, with lower-case names. */
    readonly headers: Readonly<Record<string, string>>;
    /** The body exactly as it came, read as UTF-8. A signature is checked against this text. */
    readonly rawBody: string;
    /** The body as JSON. Nothing when the body is empty or is not JSON. */
    readonly body: Schema.Json | undefined;
    /** When haumea received the request, as an ISO time. */
    readonly receivedAt: string;
}

/** What a check answers: `true` accepts. `false`, or a short reason in general words, refuses with 401. */
export type Verdict = boolean | string;

/** The provider's own authentication of a request, bound to the plugin's host. */
export type Verify<S> = (request: PluginRequest, settings: S) => Work<Verdict>;

/** A setting that a check reads: the value, or how to read it from the instance's settings. */
type FromSettings<S> = string | ((settings: S) => string);

const read = <S>(value: FromSettings<S>, settings: S): string =>
    typeof value === "function" ? value(settings) : value;

/** One signature to check. */
export interface Signature {
    readonly algorithm: "sha1" | "sha256" | "sha512";
    readonly secret: string;
    /** The exact text that the sender signed. */
    readonly payload: string;
    /** The signature that the request carries. */
    readonly signature: string;
    /** Text in front of the digest, such as `sha256=` or `v1=`. */
    readonly prefix?: string | undefined;
    /** How the digest is written. The default is `hex`. */
    readonly encoding?: "hex" | "base64" | undefined;
}

/**
 * Whether a signature is the HMAC of the payload with the secret. The comparison takes the same time for a right
 * and a wrong signature. An empty secret matches nothing: anyone can compute its HMAC.
 */
export const signatureMatches = (given: Signature): boolean =>
    given.secret !== "" &&
    sameSecret(
        given.signature,
        `${given.prefix ?? ""}${createHmac(given.algorithm, given.secret)
            .update(given.payload)
            .digest(given.encoding ?? "hex")}`
    );

/** How `hmac` finds the parts of a signed request. */
export interface HmacOptions<S> {
    readonly algorithm: Signature["algorithm"];
    /** The signing secret, or how to read it from the settings: `(settings) => settings.signingSecret`. */
    readonly secret: FromSettings<S>;
    /** The text that the provider signs, such as `request.rawBody`, or a timestamp and the body. */
    readonly payload: (request: PluginRequest) => string;
    /** The signature of the request, most often a header. */
    readonly signature: (request: PluginRequest) => string | undefined;
    readonly prefix?: string;
    readonly encoding?: "hex" | "base64";
    /** The time the provider sent the request, in seconds since 1970. With it, an old request is refused. */
    readonly timestamp?: (request: PluginRequest) => string | undefined;
    /** How old, or how far ahead, the timestamp may be. The default is 300 seconds. */
    readonly maxAgeSeconds?: number;
}

/** The default replay window, as Slack and Stripe use it. */
export const MAX_AGE_SECONDS = 300;

/** Why a timestamp does not pass, or nothing. */
const staleReason = <S>(
    options: HmacOptions<S>,
    request: PluginRequest
): string | undefined => {
    if (options.timestamp === undefined) return undefined;

    const sent = Number(options.timestamp(request) ?? "");
    const limit = options.maxAgeSeconds ?? MAX_AGE_SECONDS;

    if (!Number.isFinite(sent) || sent <= 0)
        return "The request has no timestamp.";

    return Math.abs(Date.parse(request.receivedAt) / 1000 - sent) > limit
        ? `The timestamp of the request is more than ${limit} seconds from now.`
        : undefined;
};

/**
 * A check for a provider that signs its requests: `verify: haumea.hmac({ ... })`. It refuses a request without a
 * signature, with a wrong one, and (with `timestamp`) one outside the replay window. The reasons name no secret.
 */
export const hmac =
    <S>(options: HmacOptions<S>) =>
    (request: PluginRequest, settings: S): Effect.Effect<true | string> =>
        Effect.sync(() => {
            const signature = options.signature(request);

            if (signature === undefined || signature === "")
                return "The request has no signature.";

            const stale = staleReason(options, request);

            if (stale !== undefined) return stale;

            return (
                signatureMatches({
                    algorithm: options.algorithm,
                    secret: read(options.secret, settings),
                    payload: options.payload(request),
                    signature,
                    prefix: options.prefix,
                    encoding: options.encoding,
                }) || "The signature does not match."
            );
        });

/**
 * A check for a sender that puts a shared secret in a header: `verify: haumea.sharedSecret({ header, secret })`.
 * The header name is matched without regard to case.
 */
export const sharedSecret =
    <S>(options: {
        readonly header: string;
        readonly secret: FromSettings<S>;
    }) =>
    (request: PluginRequest, settings: S): Effect.Effect<true | string> =>
        Effect.sync(
            () =>
                sameSecret(
                    request.headers[options.header.toLowerCase()] ?? "",
                    read(options.secret, settings)
                ) ||
                `The header ${options.header.toLowerCase()} is missing or does not match.`
        );
