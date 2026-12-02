// Owns the fixture of the model crossing tests: a real config with env references, its plugins, and one worker
// request that offers tools by name. No socket is opened.
import { Effect, Layer } from "effect";
import { textOutput, type AgentTool } from "../../src/agent/tool.ts";
import { toolkitOf } from "../../src/agent/model-request.ts";
import { decodeConfig, HaumeaConfig } from "../../src/app/config.ts";
import { configuredModels } from "../../src/app/layers.ts";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import type { Plugin } from "../../src/plugins/api.ts";
import { configuredPlugins } from "../../src/plugins/load.ts";
import { completion, transport } from "../plugin/model-support.ts";

/** A tool that takes any arguments, under the given name. */
export const offered = (name: string): AgentTool => ({
    name,
    description: "A tool of the test",
    parameters: { type: "object" },
    readOnlyHint: true,
    run: () => Effect.succeed(textOutput("ok")),
});

/** A chat completion that says `text` and calls each tool with its JSON arguments. */
export const calling = (
    text: string,
    calls: ReadonlyArray<{ id: string; name: string; arguments: string }>
) => ({
    ...completion(),
    choices: [
        {
            index: 0,
            finish_reason: "tool_calls",
            message: {
                role: "assistant",
                content: text,
                tool_calls: calls.map((call) => ({
                    id: call.id,
                    type: "function",
                    function: { name: call.name, arguments: call.arguments },
                })),
            },
        },
    ],
});

/** What one crossing test sets up. */
export interface Crossing {
    /** The `models` entry of the config document; a value may be an `env:` reference. */
    readonly models: Readonly<Record<string, string>>;
    /** The `pluginSettings` of the plugin named `private`. */
    readonly settings?: Readonly<Record<string, string>>;
    readonly env?: Readonly<Record<string, string>>;
    readonly plugin?: Plugin;
    /** The names of the tools that the request offers. */
    readonly tools: ReadonlyArray<string>;
    /** What the endpoint answers. A custom model does not read it. */
    readonly body?: object;
    /** The HTTP status of the answer. Without it the endpoint answers 200. */
    readonly status?: number;
}

/** Ask the worker one time through the models that the config selects. Answers the result and the requests. */
export const cross = async (setup: Crossing) => {
    const config = await Effect.runPromise(
        decodeConfig(
            JSON.stringify({
                models: { url: "https://main.example/v1", ...setup.models },
                sources: {},
                policy: { mode: "observe", rules: [], tools: [], sources: {} },
                pluginSettings: { private: setup.settings ?? {} },
            }),
            setup.env ?? {}
        )
    );

    const http = transport(() => ({
        status: setup.status ?? 200,
        body: setup.body ?? completion(),
    }));

    const bundled =
        setup.plugin === undefined
            ? []
            : [{ name: "private", plugin: setup.plugin }];

    const state = Layer.succeed(HaumeaConfig, config);

    const layer = configuredModels(http.layer).pipe(
        Layer.provide(
            Layer.mergeAll(
                ModelUsage.layer,
                state,
                configuredPlugins(bundled).pipe(Layer.provide(state))
            )
        )
    );

    const result = await Effect.runPromise(
        Effect.scoped(
            Effect.gen(function* () {
                const llm = yield* Llm;

                return yield* llm.worker
                    .generateText({
                        prompt: "ping",
                        toolkit: toolkitOf(setup.tools.map(offered)),
                        disableToolCallResolution: true,
                    })
                    .pipe(Effect.result);
            }).pipe(Effect.provide(layer))
        )
    );

    return { result, seen: http.seen };
};
