// Owns the fixture of the live text tests: an endpoint whose stream the test writes piece by piece. No socket.
import { Effect, Layer, type Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { liveTexts } from "../../src/agent/live-text.ts";
import { completion, requestBody } from "../plugin/model-support.ts";

const chunk = (
    choices: ReadonlyArray<Readonly<Record<string, Schema.Json>>>
) => ({
    id: "chatcmpl-1",
    object: "chat.completion.chunk",
    created: 1,
    model: "answer",
    choices,
});

/** A plain chat completion, as the endpoint answers a request without a stream. */
export type Completion = ReturnType<typeof completion>;

/** One piece of text of the stream. */
export const piece = (content: string) =>
    chunk([{ index: 0, delta: { content }, finish_reason: null }]);

/** A whole tool call of the stream. */
export const called = (
    id: string,
    name: string,
    args: Readonly<Record<string, string>>
) =>
    chunk([
        {
            index: 0,
            delta: {
                tool_calls: [
                    {
                        index: 0,
                        id,
                        type: "function",
                        function: { name, arguments: JSON.stringify(args) },
                    },
                ],
            },
            finish_reason: null,
        },
    ]);

/** The last events of a whole stream: the finish reason, the usage and the end mark. */
export const ending = (reason = "stop") => [
    chunk([{ index: 0, delta: {}, finish_reason: reason }]),
    { ...chunk([]), usage: completion().usage },
    "[DONE]" as const,
];

/** Wait until `seen` holds, for at most two seconds of real time. */
export const until = (seen: () => boolean) =>
    Effect.promise(async () => {
        for (let tries = 0; tries < 400 && !seen(); tries++)
            await new Promise((resolve) => setTimeout(resolve, 5));

        if (!seen()) throw new Error("The awaited state did not come.");
    });

/**
 * An endpoint that answers a stream request with a stream the test writes, and a plain request with `plain`.
 * `bodies` are the request bodies in order.
 */
export const streamingEndpoint = (plain: Completion = completion("pong")) => {
    const bodies: Array<string> = [];
    const streams: Array<ReadableStreamDefaultController<Uint8Array>> = [];
    const encoder = new TextEncoder();

    const client = HttpClient.make((request) => {
        const body = requestBody(request);
        const streamed = body.includes('"stream":true');

        bodies.push(body);

        const answer = streamed
            ? new Response(
                  new ReadableStream<Uint8Array>({
                      start: (controller) => {
                          streams.push(controller);
                      },
                  }),
                  { headers: { "content-type": "text/event-stream" } }
              )
            : new Response(JSON.stringify(plain), {
                  headers: { "content-type": "application/json" },
              });

        return Effect.succeed(HttpClientResponse.fromWeb(request, answer));
    });

    const texts = liveTexts();

    return {
        bodies,
        texts,
        layer: Layer.succeed(HttpClient.HttpClient, client),
        /** Whether the newest stream request arrived. */
        opened: (count = 1) => streams.length >= count,
        /** Write events to the newest stream. */
        send: (
            ...events: ReadonlyArray<ReturnType<typeof chunk> | "[DONE]">
        ) => {
            for (const event of events)
                streams
                    .at(-1)
                    ?.enqueue(
                        encoder.encode(
                            `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`
                        )
                    );
        },
        /** End the newest stream, whole or not. */
        close: () => streams.at(-1)?.close(),
    };
};
