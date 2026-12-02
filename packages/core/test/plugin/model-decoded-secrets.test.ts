// Owns the rule that decoded tool arguments pass exactly as the model gave them, while the text is redacted.
import { Effect, Layer, Schema } from "effect";
import { Tool, Toolkit } from "effect/ai";
import { expect, it } from "vitest";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { completion, handedKeys, transport } from "./model-support.ts";

it("keeps the call id and decoded argument strings at every depth, and redacts the env secrets in the text", async () => {
    const endpoint = {
        url: "https://example.test/v1",
        apiKey: "stop",
        headers: { "x-key": "text" },
        model: "answer",
    };

    const http = transport(() => ({
        status: 200,
        body: {
            ...completion(),
            choices: [
                {
                    index: 0,
                    finish_reason: "stop",
                    message: {
                        role: "assistant",
                        content: "echo stop text",
                        tool_calls: [
                            {
                                id: "stop-call",
                                type: "function",
                                function: {
                                    name: "read",
                                    arguments: String.raw`{"token":"\u0073top","nested":[{"type":"\u0074ext","role":"\u0073top","object":"\u0074ext","finish_reason":"\u0073top"}],"text":"keep","count":2,"enabled":true,"empty":null}`,
                                },
                            },
                        ],
                    },
                },
            ],
        },
    }));

    const toolkit = Toolkit.make(
        Tool.make("read", {
            parameters: Schema.Struct({
                token: Schema.String,
                nested: Schema.Array(
                    Schema.Struct({
                        type: Schema.String,
                        role: Schema.String,
                        object: Schema.String,
                        finish_reason: Schema.String,
                    })
                ),
                text: Schema.String,
                count: Schema.Number,
                enabled: Schema.Boolean,
                empty: Schema.Null,
            }),
            success: Schema.String,
        })
    );

    await Effect.runPromise(
        Effect.scoped(
            Effect.gen(function* () {
                const llm = yield* Llm;

                const answer = yield* llm.worker.generateText({
                    prompt: "ping",
                    toolkit,
                    disableToolCallResolution: true,
                });

                expect(answer.text).toBe(
                    "echo [redacted:env:KEY] [redacted:env:HEADER]"
                );
                expect(answer.finishReason).toBe("stop");
                expect(answer.toolCalls[0]).toMatchObject({
                    type: "tool-call",
                    id: "stop-call",
                    name: "read",
                    params: {
                        token: "stop",
                        nested: [
                            {
                                type: "text",
                                role: "stop",
                                object: "text",
                                finish_reason: "stop",
                            },
                        ],
                        text: "keep",
                        count: 2,
                        enabled: true,
                        empty: null,
                    },
                });
                expect(answer.usage.inputTokens.total).toBe(11);
            }).pipe(
                Effect.provide(
                    Llm.endpoints(
                        { worker: endpoint, assessor: endpoint },
                        http.layer,
                        handedKeys({ KEY: "stop", HEADER: "text" })
                    ).pipe(Layer.provide(ModelUsage.layer))
                )
            )
        )
    );
});
