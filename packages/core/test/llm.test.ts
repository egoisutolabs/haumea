// Tests of the model service over real HTTP: the request that reaches an OpenAI-compatible gateway, and the meter.
import { createServer, type Server } from "node:http";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { ModelUsage } from "../src/llm/usage.ts";
import { Llm } from "../src/llm.ts";

interface Seen {
    readonly path: string;
    readonly authorization: string;
    readonly model: string;
}

const ANSWER = {
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1,
    model: "any",
    choices: [
        {
            index: 0,
            message: { role: "assistant", content: "pong" },
            finish_reason: "stop",
        },
    ],
    usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
};

interface Gateway {
    readonly url: string;
    readonly seen: Array<Seen>;
    readonly server: Server;
}

/** The port a server listens on. */
const portOf = (server: Server): number =>
    Schema.decodeUnknownSync(Schema.Struct({ port: Schema.Number }))(
        server.address()
    ).port;

/** A gateway that answers each chat completion with `pong`, or with HTTP 500 for the model `broken`. */
const gateway = Effect.acquireRelease(
    Effect.callback<Gateway>((resume) => {
        const seen: Array<Seen> = [];

        const server = createServer((request, response) => {
            let body = "";

            request.on("data", (chunk: Buffer) => {
                body += chunk.toString();
            });
            request.on("end", () => {
                const model = String(JSON.parse(body).model);

                seen.push({
                    path: request.url ?? "",
                    authorization: request.headers.authorization ?? "",
                    model,
                });
                response.writeHead(model === "broken" ? 500 : 200, {
                    "content-type": "application/json",
                });
                response.end(
                    JSON.stringify(
                        model === "broken"
                            ? { error: { message: "gateway down" } }
                            : ANSWER
                    )
                );
            });
        });

        server.listen(0, "127.0.0.1", () => {
            resume(
                Effect.succeed({
                    url: `http://127.0.0.1:${portOf(server)}/v1`,
                    seen,
                    server,
                })
            );
        });
    }),
    (started) => Effect.sync(() => started.server.close())
);

describe("the model service", () => {
    it.live(
        "sends each role's model and the key to the gateway, and counts the tokens of the answer",
        () =>
            Effect.gen(function* () {
                const { url, seen } = yield* gateway;

                const context = yield* Layer.build(
                    Llm.layer({
                        url,
                        apiKey: "sk-test",
                        worker: "worker-model",
                        assessor: "broken",
                    }).pipe(Layer.provideMerge(ModelUsage.layer))
                );

                const llm = yield* Llm.pipe(Effect.provideContext(context));

                const usage = yield* ModelUsage.pipe(
                    Effect.provideContext(context)
                );

                const answer = yield* llm.worker.generateText({
                    prompt: "ping",
                });

                expect(answer.text).toBe("pong");
                expect(seen[0]).toEqual({
                    path: "/v1/chat/completions",
                    authorization: "Bearer sk-test",
                    model: "worker-model",
                });

                // A request that the gateway fails is counted as failed, with no tokens.
                const failed = yield* llm.assessor
                    .generateText({ prompt: "ping" })
                    .pipe(Effect.flip);

                expect(String(failed)).toContain("gateway down");

                const { models } = yield* usage.snapshot;

                expect(models["worker"]).toMatchObject({
                    calls: 1,
                    failed: 0,
                    inputTokens: 11,
                    outputTokens: 3,
                });
                expect(models["assessor"]).toMatchObject({
                    calls: 1,
                    failed: 1,
                    inputTokens: 0,
                });
            })
    );
});
