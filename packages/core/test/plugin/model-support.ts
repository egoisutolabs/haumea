// Owns a recording HTTP client for model endpoint tests; it opens no socket.
import { Effect, Layer } from "effect";
import {
    HttpClient,
    HttpClientResponse,
    type HttpClientRequest,
} from "effect/http";
import type { HaumeaConfigValue } from "../../src/app/config/schema.ts";
import { pluginRedactor } from "../../src/plugins/redact.ts";

/**
 * The answering redactor of a test without a config: these values, by variable name, are the secrets that the
 * host handed to each model, as when the config reads its key from an `env:` reference.
 */
export const handedKeys = (secrets: Readonly<Record<string, string>>) => () =>
    pluginRedactor(
        Object.entries(secrets).map(([name, value]) => ({ name, value }))
    );

/** The main endpoint settings used by routing tests. */
export const settings = {
    url: "https://main.example/v1",
    apiKey: "main-key",
    worker: "worker-id",
    assessor: "assessor-id",
};

/** A complete config with no external systems. */
export const config: HaumeaConfigValue = {
    models: settings,
    sources: {},
    policy: { mode: "observe", rules: [], sources: {}, tools: [] },
};

/** One successful chat completion with metered usage. */
export const completion = (text = "pong") => ({
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1,
    model: "answer",
    choices: [
        {
            index: 0,
            message: { role: "assistant", content: text },
            finish_reason: "stop",
        },
    ],
    usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
});

/** Record requests and answer from a script, without listening on a port. */
export const transport = (
    reply: (attempt: number) => { status: number; body: object } = () => ({
        status: 200,
        body: completion(),
    })
) => {
    const seen: Array<HttpClientRequest.HttpClientRequest> = [];

    const client = HttpClient.make((request) => {
        seen.push(request);
        const response = reply(seen.length);

        return Effect.succeed(
            HttpClientResponse.fromWeb(
                request,
                new Response(JSON.stringify(response.body), {
                    status: response.status,
                    headers: { "content-type": "application/json" },
                })
            )
        );
    });

    return { seen, layer: Layer.succeed(HttpClient.HttpClient, client) };
};

/** Read the JSON body sent by the compatible API client. */
export const requestBody = (
    request: HttpClientRequest.HttpClientRequest | undefined
): string =>
    request?.body._tag === "Uint8Array"
        ? new TextDecoder().decode(request.body.body)
        : "";
