// Owns whether the loaded plugins can work together: each name is allowed, and no two parts have one name.
import { commandNameProblem } from "./command.ts";
import type { LoadedPlugin } from "./loaded.ts";
import { toolNameProblem } from "./tool.ts";

/** The words that are commands of `haumea` itself. A plugin cannot take one. */
export type Reserved = ReadonlySet<string>;

/**
 * Why the plugins cannot load together: every name that is not allowed, and every one that two parts have. Each
 * message names the plugin. `kinds` are the Source kinds haumea has itself.
 */
export const conflicts = (
    plugins: ReadonlyArray<LoadedPlugin>,
    kinds: ReadonlyArray<string>,
    reserved: Reserved = new Set()
): ReadonlyArray<string> => {
    const taken = {
        "Source kind": new Set(kinds),
        tool: new Set<string>(),
        skill: new Set<string>(),
        command: new Set(reserved),
        model: new Set<string>(),
        agent: new Set<string>(),
    };

    const claim = (
        plugin: LoadedPlugin,
        what: keyof typeof taken,
        name: string,
        problem: string | undefined
    ) => {
        if (problem !== undefined)
            return `The plugin ${plugin.name}: ${problem}.`;

        if (taken[what].has(name))
            return `The plugin ${plugin.name} adds the ${what} "${name}", which is there already.`;

        taken[what].add(name);

        return undefined;
    };

    return plugins.flatMap((plugin) =>
        [
            ...(plugin.skills ?? []).map((skill) =>
                claim(plugin, "skill", skill.name, undefined)
            ),
            ...(plugin.models ?? []).map((model) =>
                claim(plugin, "model", model.name, undefined)
            ),
            ...(plugin.agents ?? []).map((agent) =>
                claim(plugin, "agent", agent.name, undefined)
            ),
            ...plugin.sources.map((kind) =>
                claim(plugin, "Source kind", kind.kind, undefined)
            ),
            ...plugin.tools.map((tool) =>
                claim(plugin, "tool", tool.name, toolNameProblem(tool.name))
            ),
            ...plugin.commands.map((command) =>
                claim(
                    plugin,
                    "command",
                    command.name,
                    commandNameProblem(command.name)
                )
            ),
        ].flatMap((problem) => (problem === undefined ? [] : [problem]))
    );
};

/** The first of `conflicts`, or nothing. */
export const conflict = (
    plugins: ReadonlyArray<LoadedPlugin>,
    kinds: ReadonlyArray<string>,
    reserved: Reserved = new Set()
): string | undefined => conflicts(plugins, kinds, reserved)[0];
