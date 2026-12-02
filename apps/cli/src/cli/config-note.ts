// The one line a command adds when the config has mistakes that the command itself does not read: `haumea policy`
// reads the Policy and `haumea mcp list` the tool servers, and each would say nothing of a mistake elsewhere.
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { readConfig } from "@haumea/core/app/config.ts";
import { configPath } from "@haumea/core/app/home.ts";
import { Effect, Result } from "effect";
import type { Context } from "./context.ts";
import { withStoredSecrets } from "./setup-file.ts";
import { knownOf } from "./source/kinds.ts";

/** The commands that read a part of the config only, by their first words. */
const PARTIAL: ReadonlyArray<ReadonlyArray<string>> = [
    ["policy"],
    ["tools"],
    ["secret", "list"],
    ["mcp", "list"],
];

/** Whether a command line is one of a command that reads a part of the config only. */
export const readsPart = (words: ReadonlyArray<string>): boolean =>
    PARTIAL.some((start) => start.every((word, at) => words[at] === word));

/**
 * `<file> has N mistakes: haumea doctor shows them.` when the whole config, read as `haumea serve` reads it, does
 * not fit. Nothing when it fits, when there is no config, or when the only thing wrong is a secret without a
 * value: `haumea secret list` and `haumea doctor` say that.
 */
export const mistakesNote = async (
    context: Context
): Promise<string | undefined> => {
    const config = configPath(context.env, context.cwd);

    if (!existsSync(config)) return undefined;

    try {
        const known = await knownOf(context);

        const read = await Effect.runPromise(
            Effect.result(
                readConfig(
                    {
                        ...withStoredSecrets(context.env, dirname(config)),
                        HAUMEA_CONFIG: config,
                    },
                    context.cwd,
                    [],
                    known.kinds,
                    known.plugins
                )
            )
        );

        const count = Result.isFailure(read)
            ? read.failure.mistakes
            : undefined;

        if (count === undefined) return undefined;

        return `${config} has ${count === 1 ? "a mistake" : `${count} mistakes`}: \`haumea doctor\` shows ${count === 1 ? "it" : "them"}.`;
    } catch {
        // A config that cannot be read at all is said by the command itself.
        return undefined;
    }
};
