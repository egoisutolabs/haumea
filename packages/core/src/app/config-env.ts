// The `env:NAME` references of the configuration: each one is replaced with its environment variable.
// `env?:NAME` is the same for a setting that may be left out: without the variable, the setting is not there.
import { Predicate, type Schema } from "effect";

/** A config value with its env references filled, and the names of the variables that are not set. */
export interface ResolvedEnv {
    readonly value: Schema.Json;
    readonly missing: ReadonlyArray<string>;
}

const OPTIONAL = "env?:";

/** Whether a node is an optional reference whose variable is not set: the setting it is the value of is left out. */
const leftOut = (
    node: Schema.Json,
    env: Readonly<Record<string, string | undefined>>
): boolean =>
    Predicate.isString(node) &&
    node.startsWith(OPTIONAL) &&
    (env[node.slice(OPTIONAL.length)] ?? "").trim() === "";

/**
 * Replace each string `env:NAME` with the value of the environment variable NAME. Secrets stay out of the file.
 * Answers the names of the variables that are not set, or set to nothing.
 * A string `env?:NAME` is replaced the same way when the variable is set. When it is not, the key it is the
 * value of (or the list item it is) is taken out, as if the file did not have it: so a setting that the config's
 * shape needs is still refused, and a secret is never an empty text.
 */
export const resolveEnv = (
    value: Schema.Json,
    env: Readonly<Record<string, string | undefined>>
): ResolvedEnv => {
    const missing: Array<string> = [];

    const walk = (node: Schema.Json): Schema.Json => {
        if (Predicate.isString(node)) {
            // A set optional reference is read as a plain one. One that is not set was taken out by its holder.
            const plain = node.startsWith(OPTIONAL)
                ? `env:${node.slice(OPTIONAL.length)}`
                : node;

            if (!plain.startsWith("env:")) return node;

            const name = plain.slice(4);
            const found = env[name];

            // `NAME=` with no value is not a secret: an empty key would let anyone sign a request.
            if (found === undefined || found.trim() === "") {
                missing.push(name);

                return "";
            }

            return found;
        }

        if (Array.isArray(node))
            return node.filter((item) => !leftOut(item, env)).map(walk);

        if (
            node === null ||
            Predicate.isNumber(node) ||
            Predicate.isBoolean(node)
        )
            return node;

        // What is left of the JSON union is an object.
        return Object.fromEntries(
            Object.entries(node)
                .filter(([, item]) => !leftOut(item, env))
                .map(([key, item]) => [key, walk(item)])
        );
    };

    return { value: walk(value), missing };
};
