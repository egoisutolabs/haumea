// One route of the operator's dashboard: the guard first, then the handler's answer as JSON.
import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { bodyLimited } from "../sources/body.ts";
import { MARKER, refusal } from "./guard.ts";

/** The answer of an action: whether it was done, and why not when it was not. */
export const outcome = (done: boolean, why: string) =>
    done ? { done } : { done, why };

/** The answer of a request the dashboard does not serve, with why. */
const failure = (error: string, status: number) =>
    HttpServerResponse.jsonUnsafe({ error }, { status });

export type Handler = (
    query: URLSearchParams,
    request: HttpServerRequest.HttpServerRequest
) => Effect.Effect<object>;

/** The route maker of a dashboard that listens on `port`. A handler's failure is a 500 with its text. */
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

                if (refused !== undefined) return failure(refused, 403);

                const query = new URL(request.url, "http://loopback")
                    .searchParams;

                return HttpServerResponse.jsonUnsafe(
                    yield* handler(query, request)
                );
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.succeed(failure(String(cause).slice(0, 1000), 500))
                ),
                bodyLimited
            )
        );
