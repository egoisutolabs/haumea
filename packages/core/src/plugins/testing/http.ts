// A stand-in for the host's HTTP client in a test of a plugin: each request goes to a function of the test, and
// is kept. Provide it as any service: `Effect.provide(http.layer)`.
import { Effect, Layer } from "effect";
import {
    HttpClient,
    HttpClientError,
    type HttpClientRequest,
    HttpClientResponse,
} from "effect/http";

/** One request as a test reads it: `POST https://ops.example/restarts`. */
const line = (request: HttpClientRequest.HttpClientRequest) =>
    `${request.method} ${request.url}`;

/** An HTTP client that answers from `answer`. A thrown error is a network failure. */
export const fakeHttp = (
    answer: (
        request: HttpClientRequest.HttpClientRequest
    ) => Response | Promise<Response>
) => {
    const requests: Array<string> = [];
    const seen: Array<HttpClientRequest.HttpClientRequest> = [];

    const client = HttpClient.make((request) => {
        requests.push(line(request));
        seen.push(request);

        return Effect.map(
            Effect.tryPromise({
                try: async () => answer(request),
                catch: (cause) =>
                    new HttpClientError.HttpClientError({
                        reason: new HttpClientError.TransportError({
                            request,
                            cause,
                        }),
                    }),
            }),
            (web) => HttpClientResponse.fromWeb(request, web)
        );
    });

    return {
        /** Every request so far, as `METHOD url`. */
        requests,
        /** Every request so far, with its headers and body. */
        seen,
        layer: Layer.succeed(HttpClient.HttpClient, client),
    };
};
