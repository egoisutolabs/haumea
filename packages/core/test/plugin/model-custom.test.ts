// Tests a custom plugin model through the role models: the round trip, usage and the report line.
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { Prompt } from "effect/ai";
import { toolResults, userMessage } from "../../src/agent/loop.ts";
import { textOutput } from "../../src/agent/tool.ts";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { modelEndpointLines, modelEndpoints } from "../../src/llm/endpoints.ts";
import type { ModelRequest } from "../../src/plugins/models.ts";
import { settings } from "./model-support.ts";
import { customLlm, rulesPlugin, workerTurn } from "./model-custom-support.ts";

const call = { id: "c1", name: "lookup", arguments: { service: "checkout" } };

describe("a custom plugin model", () => {
    it.effect("gets the plain request and answers a tool call, then text", () =>
        Effect.gen(function* () {
            const seen: Array<ModelRequest> = [];

            const context = yield* customLlm((request) => {
                seen.push({
                    system: request.system,
                    messages: request.messages,
                    tools: request.tools,
                });

                return Effect.succeed(
                    request.messages.some((m) => m.role === "tool")
                        ? { text: "Checkout is fine." }
                        : { toolCalls: [call] }
                );
            });

            const llm = yield* Llm.pipe(Effect.provideContext(context));
            const asked = userMessage("Is checkout ok?");
            const first = yield* workerTurn(llm, [asked]);

            expect(first.toolCalls).toMatchObject([
                { id: "c1", name: "lookup", params: { service: "checkout" } },
            ]);

            const second = yield* workerTurn(llm, [
                asked,
                Prompt.makeMessage("assistant", {
                    content: [
                        Prompt.makePart("tool-call", {
                            id: "c1",
                            name: "lookup",
                            params: call.arguments,
                            providerExecuted: false,
                        }),
                    ],
                }),
                toolResults(
                    [{ id: "c1", name: "lookup", args: call.arguments }],
                    [textOutput("green")]
                ),
            ]);

            expect(second.text).toBe("Checkout is fine.");
            expect(seen[0]).toEqual({
                system: "Be brief.",
                messages: [{ role: "user", text: "Is checkout ok?" }],
                tools: [
                    {
                        name: "lookup",
                        description: "Read the state of a service",
                        parameters: expect.objectContaining({
                            properties: { service: { type: "string" } },
                        }),
                    },
                ],
            });
            expect(seen[1]?.messages.slice(1)).toEqual([
                { role: "assistant", text: "", toolCalls: [call] },
                {
                    role: "tool",
                    results: [
                        {
                            id: "c1",
                            name: "lookup",
                            text: "[call c1]\ngreen",
                            isError: false,
                        },
                    ],
                },
            ]);
        })
    );

    it.effect("counts the tokens it reports under the role", () =>
        Effect.gen(function* () {
            const context = yield* customLlm(() =>
                Effect.succeed({
                    text: "pong",
                    usage: { inputTokens: 7, outputTokens: 2 },
                })
            );

            const llm = yield* Llm.pipe(Effect.provideContext(context));
            yield* workerTurn(llm, [userMessage("ping")]);
            yield* workerTurn(llm, [userMessage("ping")]);

            const meter = yield* ModelUsage.pipe(
                Effect.provideContext(context)
            );

            expect((yield* meter.snapshot).models["worker"]).toMatchObject({
                calls: 2,
                inputTokens: 14,
                outputTokens: 4,
            });
        })
    );

    it("is listed as custom, with no host", () => {
        const plugin = rulesPlugin(() => Effect.succeed({ text: "pong" }));

        expect(
            modelEndpointLines(
                modelEndpoints({ ...settings, worker: "plugin:rules" }, [
                    plugin,
                ])
            )
        ).toEqual([
            "model worker: custom",
            "model assessor: https://main.example/v1",
        ]);
    });
});
