// Stand-in tools for a test: a tool by name with a canned answer, in place of a tool that is not there, such as
// one of a tool server. A guard plugin is tested against the tools it guards without their real plugin.
import { Effect } from "effect";
import type { ToolArgs } from "../../agent/tool.ts";
import { definePlugin } from "../contribution.ts";
import { loadedPlugin, type LoadedPlugin } from "../loaded.ts";
import { pluginTool, type PluginToolAnswer } from "../tool.ts";

/** A tool that stands in for a real one. It takes any arguments and answers what the test says. */
export interface StandInTool {
    readonly name: string;
    /** The answer: a text, an answer object, or a function of the arguments that returns one. The default is `ok`. */
    readonly answer?: PluginToolAnswer | ((args: ToolArgs) => PluginToolAnswer);
    /** The stand-in's claim that it only reads. The tier of a call is still the Policy's. */
    readonly readOnly?: boolean;
}

/** The name of the plugin that holds a test's stand-in tools. */
export const STAND_INS = "test-stand-ins";

/** The stand-ins as one loaded plugin, or nothing without any. A name that a real plugin has is an error. */
export const standIns = (
    tools: ReadonlyArray<StandInTool> | undefined,
    plugins: ReadonlyArray<LoadedPlugin>
): ReadonlyArray<LoadedPlugin> => {
    if (tools === undefined || tools.length === 0) return [];

    for (const tool of tools) {
        const owner = plugins.find((plugin) =>
            plugin.tools.some((real) => real.name === tool.name)
        );

        if (owner !== undefined)
            throw new Error(
                `The stand-in tool ${tool.name} has the name of a tool of the plugin ${owner.name}. Remove the stand-in: the real tool runs.`
            );
    }

    return [
        loadedPlugin(
            STAND_INS,
            definePlugin({
                name: STAND_INS,
                tools: tools.map((tool) => {
                    const { answer } = tool;

                    return pluginTool<ToolArgs>({
                        name: tool.name,
                        description: `A stand-in for ${tool.name} in a test.`,
                        parameters: { type: "object" },
                        readOnly: tool.readOnly ?? false,
                        run: (args) =>
                            Effect.sync(() =>
                                typeof answer === "function"
                                    ? answer(args)
                                    : (answer ?? "ok")
                            ),
                    });
                }),
            })
        ),
    ];
};

/** The names of every tool of the plugins, for a message that lists what a test can call. */
export const toolNames = (plugins: ReadonlyArray<LoadedPlugin>): string =>
    plugins
        .flatMap((plugin) => plugin.tools.map((tool) => tool.name))
        .join(", ") || "none";
