// Owns one OpenAI-compatible endpoint and its secret HTTP headers.
import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai-compat";
import { Effect, Redacted } from "effect";
import {
    Headers,
    HttpClient,
    HttpClientRequest,
    HttpClientResponse,
} from "effect/http";
import { liveModel } from "./live.ts";
import { redactFailureBody, redactModel } from "./redact.ts";
import type { Redactor } from "../plugins/redact.ts";
import type { ModelEndpoint } from "./endpoints.ts";

/** Whether the endpoint refused the request. Only such a body is redacted as one text: it becomes a failure. */
const isRefusal = (received: HttpClientResponse.HttpClientResponse) =>
    received.status < 200 || received.status >= 300;

/**
 * Construct a model with the caller's HTTP client, keeping every custom header out of traces. The body of a
 * refused request is redacted here, before it becomes a failure. The body of an answer passes as it is, as one
 * text or as a stream: its text pieces are redacted for the live text (`llm/live.ts`), and the text parts of its
 * final response are redacted after decoding (`redactModel`). Tool calls are never rewritten.
 */
export const endpointModel = (endpoint: ModelEndpoint, redact: Redactor) =>
    OpenAiLanguageModel.make({ model: endpoint.model }).pipe(
        Effect.map((model) => redactModel(liveModel(model, redact), redact)),
        Effect.provide(
            OpenAiClient.layer({
                apiUrl: endpoint.url,
                apiKey:
                    endpoint.apiKey === undefined
                        ? undefined
                        : Redacted.make(endpoint.apiKey),
                transformClient: (client) =>
                    client.pipe(
                        HttpClient.mapRequest(
                            HttpClientRequest.setHeaders(endpoint.headers ?? {})
                        ),
                        HttpClient.transformResponse((response) =>
                            response.pipe(
                                Effect.flatMap((received) =>
                                    !isRefusal(received)
                                        ? Effect.succeed(received)
                                        : received.text.pipe(
                                              Effect.map((text) => {
                                                  return HttpClientResponse.fromWeb(
                                                      received.request,
                                                      new Response(
                                                          redactFailureBody(
                                                              text,
                                                              redact
                                                          ),
                                                          {
                                                              status: received.status,
                                                              headers:
                                                                  received.headers,
                                                          }
                                                      )
                                                  );
                                              })
                                          )
                                ),
                                Effect.provideService(
                                    Headers.CurrentRedactedNames,
                                    [/.*/]
                                )
                            )
                        )
                    ),
            })
        )
    );
