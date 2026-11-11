// The setup as a person keeps it on disk: the config file as raw JSON (its `env:NAME` references kept as they are)
// and the secrets file next to it. The commands change these files; `haumea serve` reads them.
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import { Predicate, Schema } from "effect";
import { SECRETS_FILE, secretsAt } from "@haumea/core/app/home.ts";
import { Problem } from "./problem.ts";

/** A JSON object. */
export const Fields = Schema.Record(Schema.String, Schema.Json);

export type Fields = typeof Fields.Type;

const isFields = Schema.is(Fields);

/** The object under `key`, or an empty one. */
export const fieldsAt = (value: Fields, key: string): Fields => {
    const found = value[key];

    return isFields(found) ? found : {};
};

/** The list of objects under `key`, or an empty one. */
export const listAt = (value: Fields, key: string): ReadonlyArray<Fields> => {
    const found = value[key];

    return Array.isArray(found) ? found.filter(isFields) : [];
};

/** The config file as it is written, or nothing when there is none. It throws when the file is not a JSON object. */
export const readSetup = (path: string): Fields | undefined =>
    existsSync(path)
        ? Schema.decodeUnknownSync(Schema.fromJsonString(Fields))(
              readFileSync(path, "utf8")
          )
        : undefined;

/** Write the config file. Only its owner may read the directory and the file. */
export const writeSetup = (path: string, value: Fields): void => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, `${JSON.stringify(value, null, 4)}\n`, { mode: 0o600 });
};

/**
 * One line of the secrets file. haumea reads the file with Node's `parseEnv`, whose quoting is not JSON's: inside
 * single quotes and backticks every character is itself, and inside double quotes only `\n` is a mark. So the
 * value is written in the first form that `parseEnv` reads back as the same value, and a value that no form
 * keeps is refused: a secret that changes on the way would fail only later, at the service it is for.
 */
const line = (name: string, value: string): string => {
    const forms = [
        value,
        `'${value}'`,
        `\`${value}\``,
        `"${value.replaceAll("\n", "\\n")}"`,
    ];

    const kept = forms.find(
        (form) => parseEnv(`${name}=${form}\n`)[name] === value
    );

    if (kept === undefined)
        throw new Problem(
            `The value of ${name} cannot be written to the secrets file as it is (it has line breaks or every kind of quote). Set ${name} in the environment of haumea instead.`
        );

    return `${name}=${kept}`;
};

/** Set secrets in the secrets file. The other lines stay as they are; only the owner may read the file. */
export const setSecrets = (
    directory: string,
    secrets: Readonly<Record<string, string>>
): void => {
    const file = join(directory, SECRETS_FILE);
    const names = new Set(Object.keys(secrets));

    const kept = existsSync(file)
        ? readFileSync(file, "utf8")
              .split("\n")
              .filter((text) => !names.has(text.split("=")[0]?.trim() ?? ""))
        : [];

    while (kept.at(-1) === "") kept.pop();

    const added = Object.entries(secrets).map(([name, value]) =>
        line(name, value)
    );

    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(file, `${[...kept, ...added].join("\n")}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
};

/** Every `env:NAME` the config refers to, in the order of the file. */
export const referenced = (value: Schema.Json): ReadonlyArray<string> => {
    const names = new Set<string>();

    const walk = (node: Schema.Json): void => {
        if (Predicate.isString(node)) {
            if (node.startsWith("env:")) names.add(node.slice(4));

            return;
        }

        if (Array.isArray(node)) node.forEach(walk);
        else if (isFields(node)) Object.values(node).forEach(walk);
    };

    walk(value);

    return [...names];
};

/** The referenced names that have no value, in the secrets file or the environment. */
export const missingSecrets = (
    value: Fields,
    directory: string,
    env: Readonly<Record<string, string | undefined>>
): ReadonlyArray<string> => {
    const stored = secretsAt(directory);

    return referenced(value).filter(
        (name) => (env[name] ?? stored.get(name) ?? "").trim() === ""
    );
};
