// The `env:NAME` references of the configuration: each one is replaced with its environment variable.
// `env?:NAME` is the same for a setting that may be left out: without the variable, the setting is not there.
import { Predicate, type Schema } from "effect";
import type { HaumeaConfigValue } from "./schema.ts";

/** A value read from an environment reference, kept with its variable name. */
export interface EnvReference {
    readonly name: string;
    readonly value: string;
}

/** An env reference with the place of its setting in the config: the keys from the top, a list index as text. */
export interface PlacedReference extends EnvReference {
    readonly path: ReadonlyArray<string>;
}

const referencesByConfig = new WeakMap<
    HaumeaConfigValue,
    ReadonlyArray<PlacedReference>
>();

/** Keep env provenance with a decoded config without exposing it in serialized settings. */
export const retainEnvReferences = <A extends HaumeaConfigValue>(
    config: A,
    references: ReadonlyArray<PlacedReference>
): A => {
    referencesByConfig.set(config, references);

    return config;
};

/** Read only the references resolved for this config, never the process environment. */
export const envReferences = (
    config: HaumeaConfigValue
): ReadonlyArray<PlacedReference> => referencesByConfig.get(config) ?? [];

/**
 * The references of the settings under one place of the config, such as `["pluginSettings", "rota"]`. These are
 * the secrets that the host hands to the party that reads this part of the config.
 */
export const referencesUnder = (
    references: ReadonlyArray<PlacedReference>,
    path: ReadonlyArray<string>
): ReadonlyArray<PlacedReference> =>
    references.filter((reference) =>
        path.every((key, index) => reference.path[index] === key)
    );

/** A config value with its env references filled, and the names of the variables that are not set. */
export interface ResolvedEnv {
    readonly value: Schema.Json;
    readonly missing: ReadonlyArray<string>;
    /** Each reference whose variable is not set, with the place of its setting. */
    readonly unset: ReadonlyArray<Omit<PlacedReference, "value">>;
    readonly references: ReadonlyArray<PlacedReference>;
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
    const unset: Array<Omit<PlacedReference, "value">> = [];
    const references: Array<PlacedReference> = [];

    const walk = (
        node: Schema.Json,
        path: ReadonlyArray<string>
    ): Schema.Json => {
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
                unset.push({ name, path });

                return "";
            }

            references.push({ name, value: found, path });

            return found;
        }

        if (Array.isArray(node))
            return node
                .filter((item) => !leftOut(item, env))
                .map((item, index) => walk(item, [...path, String(index)]));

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
                .map(([key, item]) => [key, walk(item, [...path, key])])
        );
    };

    return { value: walk(value, []), missing, unset, references };
};

/**
 * The env references of a whole config document that are set, each with its value and its place. Startup and the
 * commands both read them here, so both hand the same secrets to the same party.
 */
export const configReferences = (
    document: Schema.Json,
    env: Readonly<Record<string, string | undefined>>
): ReadonlyArray<PlacedReference> => resolveEnv(document, env).references;
