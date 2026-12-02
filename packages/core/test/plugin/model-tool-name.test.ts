// Owns the rule that a tool name never fails a model call: a tool named like the endpoint's key is offered and
// called by that name.
import { Effect, Layer, Schema } from "effect";
import { Tool, Toolkit } from "effect/ai";
import { expect, it } from "vitest";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import {
    completion,
    handedKeys,
    requestBody,
    transport,
} from "./model-support.ts";

const secret = "abc12";

it("offers a tool whose name holds the endpoint's env key, and passes the model's call of it", async () => {
    const name = `read-${secret}`;

    const endpoint = {
        url: "https://example.test/v1",
        apiKey: secret,
        model: "m",
    };

    const http = transport(() => ({
        status: 200,
        body: {
            ...completion(),
            choices: [
                {
                    index: 0,
                    finish_reason: "tool_calls",
                    message: {
                        role: "assistant",
                        content: "",
                        tool_calls: [
                            {
                                id: "call_1",
                                type: "function",
                                function: { name, arguments: "{}" },
                            },
                        ],
                    },
                },
            ],
        },
    }));

    const answer = await Effect.runPromise(
        Effect.gen(function* () {
            const llm = yield* Llm;

            return yield* llm.worker.generateText({
                prompt: "ping",
                toolkit: Toolkit.make(
                    Tool.make(name, {
                        parameters: Tool.EmptyParams,
                        success: Schema.String,
                    })
                ),
                disableToolCallResolution: true,
            });
        }).pipe(
            Effect.provide(
                Llm.endpoints(
                    { worker: endpoint, assessor: endpoint },
                    http.layer,
                    handedKeys({ MODEL_KEY: secret })
                ).pipe(Layer.provide(ModelUsage.layer))
            )
        )
    );

    expect(requestBody(http.seen[0])).toContain(`"name":"${name}"`);
    expect(http.seen).toHaveLength(1);
    expect(answer.toolCalls.map((call) => call.name)).toEqual([name]);
});
