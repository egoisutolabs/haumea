// Owns the rule that a model's call runs as the model gave it: a setting's value in an argument or in a tool name
// is not replaced, whether the setting is plain or read from `env:`. Proved through the real model crossing.
import { Effect, Layer, Schema } from "effect";
import { Tool, Toolkit } from "effect/ai";
import { expect, it } from "vitest";
import { configuredModels } from "../../src/app/layers.ts";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { API } from "../../src/plugins/api.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { completion, transport } from "./model-support.ts";
import { rota, rotaConfig, rotaLayer } from "../support/plugin/config.ts";

const Team = Schema.Struct({ team: Schema.String });

/** The model answers a call of `page` with this team; the tool runs with what the host then holds. */
const paged = async (
    settings: Record<string, string>,
    env: Record<string, string>,
    team: string,
    name = "page"
) => {
    const got: Array<string> = [];

    const plugin = rota(() => ({
        tools: [
            API.tool({
                name,
                description: "Page a team",
                parameters: Team,
                run: (args) =>
                    Effect.sync(() => {
                        got.push(args.team);

                        return `paged ${args.team}`;
                    }),
            }),
        ],
    }));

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
                        content: `I will page ${team}`,
                        tool_calls: [
                            {
                                id: "call_1",
                                type: "function",
                                function: {
                                    name,
                                    arguments: JSON.stringify({ team }),
                                },
                            },
                        ],
                    },
                },
            ],
        },
    }));

    const toolkit = Toolkit.make(
        Tool.make(name, { parameters: Team, success: Schema.String })
    );

    return Effect.runPromise(
        Effect.gen(function* () {
            const llm = yield* Llm;
            const plugins = yield* Plugins;

            const answer = yield* llm.worker.generateText({
                prompt: `page ${team}`,
                toolkit,
                disableToolCallResolution: true,
            });

            const params = Schema.decodeUnknownSync(Team)(
                answer.toolCalls[0]?.params
            );

            const output = yield* plugins[0]!.tools[0]!.run(params);

            return {
                text: answer.text,
                called: answer.toolCalls[0]?.name,
                offered: plugins[0]!.tools[0]!.name,
                params,
                got,
                output: output.text,
            };
        }).pipe(
            Effect.provide(
                configuredModels(http.layer).pipe(
                    Layer.provideMerge(
                        rotaLayer(plugin, await rotaConfig(settings, env))
                    ),
                    Layer.provide(ModelUsage.layer)
                )
            )
        )
    );
};

it("runs a tool with an argument that equals a plain setting, and keeps the word in the model's text", async () => {
    const seen = await paged({ team: "payments" }, {}, "payments");

    expect(seen.text).toBe("I will page payments");
    expect(seen.params).toEqual({ team: "payments" });
    expect(seen.got).toEqual(["payments"]);
    expect(seen.output).toBe("paged payments");
});

it("runs a call as the model gave it when an argument holds an env value of a plugin, such as a login", async () => {
    const seen = await paged(
        { login: "env:GITHUB_LOGIN" },
        { GITHUB_LOGIN: "acme" },
        "acme/widgets#12 cc @acme-bot"
    );

    expect(seen.text).toBe("I will page acme/widgets#12 cc @acme-bot");
    expect(seen.got).toEqual(["acme/widgets#12 cc @acme-bot"]);
    // What the plugin hands back is still redacted for the value that the host handed to it.
    expect(seen.output).toBe(
        "paged [redacted:env:GITHUB_LOGIN]/widgets#12 cc @[redacted:env:GITHUB_LOGIN]-bot"
    );
});

it("lets a model call a tool whose name holds an env value, by its real name", async () => {
    const seen = await paged(
        { stage: "env:STAGE" },
        { STAGE: "prod" },
        "eu",
        "deploy_prod"
    );

    expect(seen.offered).toBe("deploy_prod");
    expect(seen.called).toBe("deploy_prod");
    expect(seen.got).toEqual(["eu"]);
});
