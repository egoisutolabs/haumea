// The `env:NAME` references of the configuration: each one is replaced with its environment variable.
import { Predicate, type Schema } from "effect";

/** A config value with its env references filled, and the names of the variables that are not set. */
export interface ResolvedEnv {
    readonly value: Schema.Json;
    readonly missing: ReadonlyArray<string>;
}

/**
 * Replace each string `env:NAME` with the value of the environment variable NAME. Secrets stay out of the file.
 * Answers the names of the variables that are not set, or set to nothing.
 */
export const resolveEnv = (
    value: Schema.Json,
    env: Readonly<Record<string, string | undefined>>
): ResolvedEnv => {
    const missing: Array<string> = [];

    const walk = (node: Schema.Json): Schema.Json => {
        if (Predicate.isString(node)) {
            if (!node.startsWith("env:")) return node;

            const name = node.slice(4);
            const found = env[name];

            // `NAME=` with no value is not a secret: an empty key would let anyone sign a request.
            if (found === undefined || found.trim() === "") {
                missing.push(name);

                return "";
            }

            return found;
        }

        if (Array.isArray(node)) return node.map(walk);

        if (
            node === null ||
            Predicate.isNumber(node) ||
            Predicate.isBoolean(node)
        )
            return node;

        // What is left of the JSON union is an object.
        return Object.fromEntries(
            Object.entries(node).map(([key, item]) => [key, walk(item)])
        );
    };

    return { value: walk(value), missing };
};
