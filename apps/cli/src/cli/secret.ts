// `haumea secret`: keep the secrets the config names, in the secrets file, without a person opening it.
import { secretsAt } from "@haumea/core/app/home.ts";
import { paths, Problem, setupOf, type Context } from "./context.ts";
import { referenced, setSecrets } from "./setup-file.ts";

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const set = async (context: Context, name: string | undefined) => {
    if (name === undefined || !NAME.test(name))
        throw new Problem("Usage: haumea secret set NAME");

    // The value never comes from the command line: it would stay in the shell's history.
    const value = (await context.readSecret(`${name}: `)).trim();

    if (value === "") throw new Problem("No value was given.");

    setSecrets(paths(context).directory, { [name]: value });
    context.say(`Stored ${name}.`);
};

/** The names the config refers to, and whether each has a value. No value is ever printed. */
const list = (context: Context) => {
    const stored = secretsAt(paths(context).directory);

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

export const secret = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    if (words[0] === "set") return set(context, words[1]);

    if (words[0] === "list") return list(context);

    throw new Problem("Usage: haumea secret set NAME | haumea secret list");
};
