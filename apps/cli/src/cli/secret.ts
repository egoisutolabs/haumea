// `haumea secret`: keep the secrets the config names, in the secrets file, without a person opening it.
import { paths, Problem, setupOf, type Context } from "./context.ts";
import {
    storedSecrets,
    referenced,
    removeSecrets,
    setSecrets,
} from "./setup-file.ts";
import { usageProblem } from "./usage.ts";

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const set = async (context: Context, name: string | undefined) => {
    if (name === undefined)
        throw usageProblem(["secret", "set"], "Give the name of the secret.");

    if (!NAME.test(name))
        throw usageProblem(
            ["secret", "set"],
            `"${name}" is not a name of a secret.`
        );

    // The value never comes from the command line: it would stay in the shell's history.
    const value = (await context.readSecret(`${name}: `)).trim();

    if (value === "") throw new Problem("No value was given.");

    setSecrets(paths(context).directory, { [name]: value });
    context.say(
        `Stored ${name}. A haumea that runs reads it at its next start.`
    );
};

const remove = (context: Context, name: string | undefined) => {
    if (name === undefined)
        throw usageProblem(
            ["secret", "remove"],
            "Give the name of the secret."
        );

    const { directory } = paths(context);

    if (removeSecrets(directory, [name]).length === 0)
        throw new Problem(
            `The secrets file has no ${name}. \`haumea secret list\` shows the names the config uses.`
        );

    context.say(
        referenced(setupOf(context)).includes(name)
            ? `Removed ${name} from the secrets file. The config still names it as env:${name}: haumea does not start until it has a value again, or the config no longer names it.`
            : `Removed ${name} from the secrets file.`
    );
};

/** The names the config refers to, and whether each has a value. No value is ever printed. */
const list = (context: Context) => {
    const stored = storedSecrets(paths(context).directory);

    for (const name of referenced(setupOf(context))) {
        const where =
            (context.env[name] ?? "").trim() !== ""
                ? "set in the environment"
                : (stored.get(name) ?? "").trim() !== ""
                  ? "set"
                  : "MISSING";

        context.say(`${name.padEnd(32)} ${where}`);
    }
};

/** Store a secret, or list the names the config uses. */
export const secret = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    if (words[0] === "set") return set(context, words[1]);

    if (words[0] === "list") return list(context);

    if (words[0] === "remove") return remove(context, words[1]);

    throw usageProblem(["secret", ...words]);
};
