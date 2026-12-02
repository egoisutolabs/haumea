// Owns `key=value` as a person types it for a command that writes the config: the value read as JSON or as text,
// the place of a dotted key, and the rule that a secret is never written as a value. `haumea plugin set` and
// `haumea config set` share it.
import { Schema } from "effect";
import { Problem } from "./problem.ts";
import { Fields } from "./setup-file.ts";
import { usageProblem } from "./usage.ts";

const isFields = Schema.is(Fields);

/** A key whose value is a secret by its name: `token`, `apiKey`, `client_secret`, `password`. */
const SECRET_KEY =
    /token|secret|password|passwd|(^|[^a-z])key$|apikey|api_key/i;

/** Whether the last word of a dotted key names a secret. */
export const looksSecret = (key: string): boolean =>
    SECRET_KEY.test(key.split(".").at(-1) ?? "");

/** A value as a person types it: JSON when it is JSON (a number, `true`, a list), else the text itself. */
export const valueOf = (text: string): Schema.Json => {
    try {
        const value: Schema.Json = JSON.parse(text);

        return value;
    } catch {
        return text;
    }
};

/** `entry` with the value at a dotted key, or without the key for no value. A parent that is no object is a Problem. */
export const withValue = (
    entry: Fields,
    key: ReadonlyArray<string>,
    value: Schema.Json | undefined,
    place: string
): Fields => {
    const [first = "", ...rest] = key;

    if (rest.length === 0) {
        const { [first]: _gone, ...others } = entry;

        return value === undefined ? others : { ...others, [first]: value };
    }

    const inner = entry[first];

    if (inner !== undefined && !isFields(inner))
        throw new Problem(
            `\`${place}\` is not an object, so it cannot hold \`${rest.join(".")}\`.`
        );

    const next = withValue(
        inner ?? {},
        rest,
        value,
        `${place}.${rest[0] ?? ""}`
    );

    const { [first]: _gone, ...others } = entry;

    // A parent that an `unset` left empty goes too.
    return value === undefined && Object.keys(next).length === 0
        ? others
        : { ...entry, [first]: next };
};

/** One `key=value` word, read. */
export interface Assignment {
    readonly key: string;
    readonly value: Schema.Json;
}

/**
 * One `key=value` word of a command line. A word that is not one is a usage Problem of `command`; a value for a
 * key that names a secret must be `env:NAME`, so that no secret is written into the config.
 */
export const assignmentOf = (
    item: string,
    command: ReadonlyArray<string>
): Assignment => {
    const at = item.indexOf("=");

    if (at < 1) throw usageProblem(command, `"${item}" is not key=value.`);

    const key = item.slice(0, at);
    const text = item.slice(at + 1);

    if (looksSecret(key) && !/^env\??:[A-Za-z_][A-Za-z0-9_]*$/.test(text))
        throw new Problem(
            `\`${key}\` looks like a secret, and a secret is not written into the config. Store it with \`haumea secret set NAME\` and give \`${key}=env:NAME\`. Nothing was written.`
        );

    return { key, value: valueOf(text) };
};
