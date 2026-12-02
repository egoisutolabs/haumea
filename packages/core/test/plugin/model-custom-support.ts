// Owns the fixture of the custom model tests: a worker on a plugin's `generate`, and one advertised tool.
import { Effect, Layer } from "effect";
import { textOutput, type AgentTool } from "../../src/agent/tool.ts";
import { modelTurn, toolkitOf } from "../../src/agent/model-request.ts";
import { Llm, withModel } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { modelEndpoints } from "../../src/llm/endpoints.ts";
import { definePlugin } from "../../src/plugins/contribution.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import type { CustomModel } from "../../src/plugins/models.ts";
import type { Prompt } from "effect/ai";
import { settings, transport } from "./model-support.ts";

/** The tool that the tests advertise to the model. */
export const lookup: AgentTool = {
    name: "lookup",
    description: "Read the state of a service",
    parameters: {
        type: "object",
        properties: { service: { type: "string" } },
    },
    readOnlyHint: true,
    run: () => Effect.succeed(textOutput("ok")),
};

/** A plugin that gives one custom model named `rules`. */
export const rulesPlugin = (generate: CustomModel["generate"]) =>
    loadedPlugin(
        "test",
        definePlugin({ models: [{ name: "rules", generate }] })
    );

/** The role models with the worker on `rules`, and the usage meter. No HTTP request is expected. */
export const customLlm = (generate: CustomModel["generate"]) =>
    Layer.build(
        Llm.endpoints(
            modelEndpoints({ ...settings, worker: "plugin:rules" }, [
                rulesPlugin(generate),
            ]),
            transport().layer
        ).pipe(Layer.provideMerge(ModelUsage.layer))
    );

/** One worker turn as the agent loop sends it: a system prompt, the history and the `lookup` tool. */
export const workerTurn = (
    llm: Llm["Service"],
    history: ReadonlyArray<Prompt.Message>
) =>
    modelTurn(
        {
            system: "Be brief.",
            tools: [lookup],
            maxTurns: 1,
            toolExecution: "sequential",
        },
        toolkitOf([lookup]),
        history,
        1
    ).pipe(withModel(llm.worker));
