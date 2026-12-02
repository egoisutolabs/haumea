// Owns what a Source route tells a sender whose request did nothing: one short sentence as JSON, in the shape of
// the 422 (`{"error": "..."}`). The sentences are general on purpose, one for each cause a sender can repair. They never hold a secret, and they do not say
// which part of a check failed: a person who set the sender up reads them, and so does anyone who reaches the port.
import { type Cause, Effect } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { MAX_BODY_BYTES, overBodyLimit } from "./body.ts";

/** The sentences, by the cause every kind shares. */
export const REFUSALS = {
    /** 401: the secret, the signature or the token is missing or wrong. */
    secret: "The request did not carry the right secret.",
    /** 400: the body cannot be read as the JSON the kind expects. */
    body: "The body is not JSON.",
    /** 413: the body is over the size limit (`body.ts`), and was not read. */
    large: `The body is larger than ${MAX_BODY_BYTES / (1024 * 1024)} MB.`,
    /** 404: no enabled Source has this path and method. */
    path: "No Source receives on this path.",
} as const;

/** The answer that tells the sender, in one sentence, why its request did nothing. */
export const refusal = (status: number, error: string) =>
    HttpServerResponse.jsonUnsafe({ error }, { status });

/** 401 for a request that did not prove who sent it. */
export const wrongSecret = () => refusal(401, REFUSALS.secret);

/** 400 for a body that the route cannot read. */
export const notJson = () => refusal(400, REFUSALS.body);

/** 413 for a body over the size limit. */
export const tooLarge = () => refusal(413, REFUSALS.large);

/**
 * The answer for a body whose read failed: 413 when it is over the size limit, and else `otherwise`, which is the
 * 400 of a body that is not JSON unless the route has a sentence of its own.
 */
export const unreadBody = (
    failure: Cause.YieldableError,
    otherwise: () => ReturnType<typeof refusal> = notJson
) => (overBodyLimit(failure) ? tooLarge() : otherwise());

/** The route of every path and method that no Source and no probe has: 404 with the sentence. */
export const NoSourceRoute = HttpRouter.add(
    "*",
    "/*",
    Effect.sync(() => refusal(404, REFUSALS.path))
);
