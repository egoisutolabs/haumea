// One route of the operator's dashboard: the guard first, then the handler's answer as JSON, or the response it
// made, each with the route's security headers. A request that haumea cannot read (a body or a query that does not
// decode) or that names a record nobody has answers its own status with a sentence: `Refused`.
import { Data, Effect, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { bodyLimited } from "../sources/body.ts";
import { MARKER, refusal } from "./guard.ts";

/** The answer of an action: whether it was done, and why not when it was not. */
export const outcome = (done: boolean, why: string) =>
    done ? { done } : { done, why };

/** The answer of a request the dashboard does not serve, with why. */
const failure = (error: string, status: number) =>
    HttpServerResponse.jsonUnsafe({ error }, { status });

/**
 * The headers of every answer of a route, also of a response that a handler made itself. An answer is data or a
 * closed document: it loads nothing, runs nothing, and a browser does not guess its type or keep it. A handler
 * that serves a document sets its own `content-security-policy`, and that one holds.
 */
export const DEFAULT_HEADERS = {
    "content-security-policy": "sandbox; default-src 'none'",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
};

const secured = (response: HttpServerResponse.HttpServerResponse) =>
    HttpServerResponse.setHeaders(
        response,
        Object.fromEntries(
            Object.entries(DEFAULT_HEADERS).filter(
                ([name]) => response.headers[name] === undefined
            )
        )
    );

// What the library's makers give to each response. `isHttpServerResponse` alone looks for one key, and an object
// read from JSON can have that key: such an answer is data, and it must not be sent as a response.
const MADE: object | null = Object.getPrototypeOf(HttpServerResponse.empty());

/**
 * A request the route does not take, with the sentence a person reads: 400 for a body or a query that does not
 * decode, 404 for a record that nobody has. The page shows `error` as it is.
 */
export class Refused extends Data.TaggedError("Refused")<{
    readonly status: 400 | 404;
    readonly error: string;
}> {}

/** The request cannot be read: `error` names the field and what it must be. */
export const badRequest = (error: string) =>
    new Refused({ status: 400, error });

/** The request names a record that nobody has. */
export const notFound = (error: string) => new Refused({ status: 404, error });

/**
 * The body of a request, decoded by `schema`. A body that is no JSON, or that does not fit, is a bad request with
 * `needs`: the sentence that names the fields, such as `The body needs "text": a string.`. No route reads a bad
 * body as an empty one.
 */
export const bodyOf = <A>(
    request: HttpServerRequest.HttpServerRequest,
    schema: Schema.Codec<A, unknown>,
    needs: string
): Effect.Effect<A, Refused> =>
    request.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(schema)),
        Effect.mapError(() => badRequest(needs))
    );

/**
 * The body of an action that needs none: absent or empty, it is `{}`. A body that is there must still be JSON
 * that fits.
 */
export const optionalBodyOf = <A>(
    request: HttpServerRequest.HttpServerRequest,
    schema: Schema.Codec<A, unknown>,
    needs: string
): Effect.Effect<A, Refused> =>
    request.text.pipe(
        Effect.flatMap((text) =>
            Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))(
                text.trim() === "" ? "{}" : text
            )
        ),
        Effect.flatMap(Schema.decodeUnknownEffect(schema)),
        Effect.mapError(() => badRequest(needs))
    );

export type Handler = (
    query: URLSearchParams,
    request: HttpServerRequest.HttpServerRequest
) => Effect.Effect<object, Refused>;

/** What a failed request answers. The cause can hold text of a plugin or of the outside: it goes to the log only. */
export const FAILED = "The request failed. The cause is in haumea's log.";

/** The route maker of a dashboard that listens on `port`. A handler's failure is a 500 with the fixed text. */
export const routesOn =
    (port: number) =>
    (method: "GET" | "POST", path: `/${string}`, handler: Handler) =>
        HttpRouter.add(
            method,
            path,
            Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;

                const refused = refusal(
                    {
                        method: request.method,
                        host: request.headers["host"],
                        origin: request.headers["origin"],
                        marker: request.headers[MARKER],
                    },
                    port
                );

                if (refused !== undefined)
                    return secured(failure(refused, 403));

                const query = new URL(request.url, "http://loopback")
                    .searchParams;

                const answer = yield* handler(query, request);

                // A handler that serves a document, not JSON, answers its own response.
                return secured(
                    HttpServerResponse.isHttpServerResponse(answer) &&
                        Object.getPrototypeOf(answer) === MADE
                        ? answer
                        : HttpServerResponse.jsonUnsafe(answer)
                );
            }).pipe(
                Effect.catchTag("Refused", (refused) =>
                    Effect.succeed(
                        secured(failure(refused.error, refused.status))
                    )
                ),
                Effect.catchCause((cause) =>
                    Effect.logError("a dashboard request failed", {
                        path,
                        cause: String(cause).slice(0, 1000),
                    }).pipe(Effect.as(secured(failure(FAILED, 500))))
                ),
                bodyLimited
            )
        );
