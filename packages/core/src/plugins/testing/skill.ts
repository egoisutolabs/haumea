// Read a plugin's skill as an agent reads it with `haumea_skill`, without an agent.
import { Effect } from "effect";
import { skillTools } from "../../executor/skill-tool.ts";
import type { LoadedPlugin } from "../loaded.ts";

/**
 * The text of the skill `name` as the agent gets it now: a fixed text as it is, a text function asked within its
 * deadline, both with the plugin's secrets replaced. It fails with what the agent would read when the plugin has
 * no such skill, or when its text cannot be read. An Effect in the caller's fiber: a text written with Effect
 * runs on the caller's Clock, with the Layer the test opened for the plugin.
 */
export const skillRead = (
    plugin: LoadedPlugin,
    name: string
): Effect.Effect<string, Error> =>
    Effect.gen(function* () {
        const skills = plugin.skills ?? [];
        const [reader] = skillTools(skills);

        if (
            reader === undefined ||
            !skills.some((skill) => skill.name === name)
        )
            return yield* Effect.fail(
                new Error(`Plugin ${plugin.name} has no skill ${name}.`)
            );

        const output = yield* reader.run({ name });

        return output.isError
            ? yield* Effect.fail(new Error(output.text))
            : output.text;
    });
