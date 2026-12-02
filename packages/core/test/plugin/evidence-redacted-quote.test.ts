// Owns the rule that a quote of a redacted tool result is still found after the model crossing redacts it again.
import { Effect, Layer, Schema } from "effect";
import { Prompt, Tool, Toolkit } from "effect/ai";
import { expect, it } from "vitest";
import { toolResults } from "../../src/agent/loop.ts";
import { configuredModels } from "../../src/app/layers.ts";
import { evidenceProblem } from "../../src/executor/evidence.ts";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { API } from "../../src/plugins/api.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { completion, transport } from "./model-support.ts";
import { rota, rotaConfig, rotaLayer } from "../support/plugin/config.ts";

const Report = Schema.Struct({ quote: Schema.String });

const calls = (name: string, args: { readonly quote?: string }) => ({
    ...completion(),
    choices: [
        {
            index: 0,
            finish_reason: "tool_calls",
            message: {
                role: "assistant",
                content: null,
                tool_calls: [
                    {
                        id: `call-${name}`,
                        type: "function",
                        function: { name, arguments: JSON.stringify(args) },
                    },
                ],
            },
        },
    ],
});

it("accepts a quote of a result whose mark holds a word that is itself a secret", async () => {
    // The secret is the word `TOKEN`, which is also in the mark `[redacted:env:TOKEN]`.
    const config = await rotaConfig({ token: "env:TOKEN" }, { TOKEN: "TOKEN" });
    const stored = "the key is [redacted:env:TOKEN] today";

    const plugin = rota(({ token }) => ({
        tools: [
            API.tool({
                name: "read",
                description: "Read the key",
                parameters: Schema.Struct({}),
                run: () => Effect.succeed(`the key is ${token} today`),
            }),
        ],
    }));

    const http = transport((attempt) => ({
        status: 200,
        body:
            attempt === 1
                ? calls("read", {})
                : calls("report", { quote: stored }),
    }));

    const toolkit = Toolkit.make(
        Tool.make("read", {
            parameters: Tool.EmptyParams,
            success: Schema.String,
        }),
        Tool.make("report", { parameters: Report, success: Schema.String })
    );

    const problem = await Effect.runPromise(
        Effect.gen(function* () {
            const llm = yield* Llm;
            const [loaded] = yield* Plugins;

            const ask = (prompt: Prompt.RawInput) =>
                llm.worker.generateText({
                    prompt,
                    toolkit,
                    disableToolCallResolution: true,
                });

            const first = yield* ask("read the key");
            const call = { ...first.toolCalls[0]!, args: {} };
            const output = yield* loaded!.tools[0]!.run({});

            expect(output.text).toBe(stored);

            const history = [
                ...Prompt.fromResponseParts(first.content).content,
                toolResults([call], [output]),
            ];

            const second = yield* ask(Prompt.make(history));

            const { quote } = Schema.decodeUnknownSync(Report)(
                second.toolCalls[0]?.params
            );

            return evidenceProblem(
                history,
                [{ callId: call.id, claim: "the key is set", quote }],
                new Set(["report"])
            );
        }).pipe(
            Effect.provide(
                configuredModels(http.layer).pipe(
                    Layer.provideMerge(rotaLayer(plugin, config)),
                    Layer.provide(ModelUsage.layer)
                )
            )
        )
    );

    expect(problem).toBeUndefined();
});
