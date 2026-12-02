// The files of a setup: the config, read as it is written without resolving secrets, and the secrets file. Both
// are replaced atomically after an edit, and an edit of the secrets file keeps every other value as it was.
import * as fs from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import {
    configMistakes,
    jsonMistake,
    mistakesText,
} from "@haumea/core/app/config/explain.ts";
import { SECRETS_FILE, secretsAt, withSecrets } from "@haumea/core/app/home.ts";
import { Predicate, Schema } from "effect";
import { Problem } from "./problem.ts";

/** A JSON object. */
export const Fields = Schema.Record(Schema.String, Schema.Json);

/** The fields of a JSON object. */
export type Fields = typeof Fields.Type;

const isFields = Schema.is(Fields);

/** The object under `key`. Only an absent field means an empty object. */
export const fieldsAt = (value: Fields, key: string): Fields => {
    const found = value[key];

    if (found === undefined) return {};

    if (!isFields(found))
        throw new Problem(`The field ${key} must be an object.`);

    return found;
};

/** The objects under `key`. Refuse malformed entries without dropping them. */
export const listAt = (value: Fields, key: string): ReadonlyArray<Fields> => {
    const found = value[key];

    if (found === undefined) return [];

    if (!Array.isArray(found))
        throw new Problem(`The field ${key} must be a list.`);

    return found.map((entry, index) => {
        if (!isFields(entry))
            throw new Problem(`The field ${key}[${index}] must be an object.`);

        return entry;
    });
};

/** What a command that reads the config without the plugins adds to its mistakes. */
export const UNCHECKED_SETTINGS =
    "This was checked without the Source kinds: `haumea doctor` also checks the settings of each Source.";

/**
 * Decode a part of the config. A value that does not fit is a Problem that names each mistake in plain lines.
 * `setup` is the whole file as it is written, and `at` the place of the decoded part in it.
 */
export const fitting = <A>(
    file: string,
    setup: Schema.Json,
    decode: () => A,
    at: ReadonlyArray<string> = []
): A => {
    try {
        return decode();
    } catch (error) {
        if (!Schema.isSchemaError(error)) throw error;

        throw new Problem(
            `${mistakesText(file, configMistakes(error.issue, setup, at))}\n${UNCHECKED_SETTINGS}`,
            { cause: error }
        );
    }
};

/** The config text as a JSON object. Text that is not JSON is a Problem with the line and the column. */
export const setupFrom = (text: string, path: string): Fields => {
    const mistake = jsonMistake(text, path);

    if (mistake !== undefined) throw new Problem(mistake);

    const value: Schema.Json = JSON.parse(text);

    return fitting(path, value, () => Schema.decodeUnknownSync(Fields)(value));
};

/** The config file as it is written, or nothing when there is none. A file that is no JSON object is a Problem. */
export const readSetup = (path: string): Fields | undefined =>
    fs.existsSync(path)
        ? setupFrom(fs.readFileSync(path, "utf8"), path)
        : undefined;

/** Replace a file only after its complete contents and mode are ready beside it. */
const replaceFile = (path: string, text: string, privateFile = false): void => {
    const mode = fs.existsSync(path) ? fs.statSync(path).mode & 0o777 : 0o600;

    fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = `${path}.${randomUUID()}.tmp`;

    try {
        fs.writeFileSync(temporary, text, { mode: 0o600, flag: "wx" });
        fs.chmodSync(temporary, privateFile ? 0o600 : mode);
        fs.renameSync(temporary, path);
    } finally {
        fs.rmSync(temporary, { force: true });
    }
};

/** Write the config atomically. Keep its mode; new files are private. */
export const writeSetup = (path: string, value: Fields): void =>
    replaceFile(path, `${JSON.stringify(value, null, 4)}\n`);

/** Set secrets after verifying every value. Only the owner may read the file. */
export const setSecrets = (
    directory: string,
    secrets: Readonly<Record<string, string>>
): void => {
    const file = join(directory, SECRETS_FILE);
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    replaceFile(file, editSecrets(before, secrets), true);
};

/** Take secrets out of the file. Every other value stays as it was. Answers the names that were there. */
export const removeSecrets = (
    directory: string,
    names: ReadonlyArray<string>
): ReadonlyArray<string> => {
    const file = join(directory, SECRETS_FILE);
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    const had = names.filter((name) => Object.hasOwn(parseEnv(before), name));

    if (had.length > 0) replaceFile(file, without(before, new Set(had)), true);

    return had;
};

/** Every `env:NAME` the config refers to, in the order of the file. */
export const referenced = (value: Schema.Json): ReadonlyArray<string> => {
    const names = new Set<string>();

    const walk = (node: Schema.Json): void => {
        if (Predicate.isString(node) && node.startsWith("env:"))
            names.add(node.slice(4));
        else if (Array.isArray(node)) node.forEach(walk);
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
    const stored = storedSecrets(directory);

    return referenced(value).filter(
        (name) => (env[name] ?? stored.get(name) ?? "").trim() === ""
    );
};

const line = (name: string, value: string): string => {
    const quoted = value.replaceAll("\n", "\\n");
    const forms = [value, `'${value}'`, `\`${value}\``, `"${quoted}"`];

    const kept = forms.find((form) => {
        const parsed = parseEnv(`${name}=${form}\n`);

        return Object.keys(parsed).length === 1 && parsed[name] === value;
    });

    if (kept === undefined)
        throw new Problem(
            `The value of ${name} cannot be written to the secrets file as it is. Set it in the environment of haumea instead.`
        );

    return `${name}=${kept}\n`;
};

// Keep physical lines together until the closing quote, including assignment-like text inside a value.
const without = (text: string, names: ReadonlySet<string>): string => {
    let kept = "";
    let start = 0;

    while (start < text.length) {
        const newline = text.indexOf("\n", start);
        let end = newline === -1 ? text.length : newline + 1;

        const assignment =
            /^[\t ]*(?:export[\t ]+)?([A-Za-z_][A-Za-z0-9_]*)[\t ]*=[\t ]*/.exec(
                text.slice(start, end)
            );

        const name = assignment?.[1];

        if (assignment !== null) {
            const valueStart = start + assignment[0].length;
            const quote = text[valueStart];

            if (quote === "'" || quote === '"' || quote === "`") {
                const close = text.indexOf(quote, valueStart + 1);

                if (close === -1)
                    throw new Problem(
                        "Cannot preserve the secrets file: an unterminated quoted value needs repair."
                    );
                const after = text.indexOf("\n", close + 1);
                end = after === -1 ? text.length : after + 1;
            }
        }

        if (name === undefined || !names.has(name))
            kept += text.slice(start, end);
        start = end;
    }

    return kept;
};

/** Replace whole assignments and refuse any change to values outside the requested edit. */
const editSecrets = (
    before: string,
    secrets: Readonly<Record<string, string>>
): string => {
    const names = new Set(Object.keys(secrets));

    for (const name of names)
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
            throw new Problem(`Invalid secret name: ${name}.`);
    const kept = without(before, names);

    const after =
        kept +
        (kept !== "" && !kept.endsWith("\n") ? "\n" : "") +
        Object.entries(secrets)
            .map(([name, value]) => line(name, value))
            .join("");

    const expected = { ...parseEnv(before), ...secrets };
    const actual = parseEnv(after);

    if (
        Object.keys(expected).length !== Object.keys(actual).length ||
        Object.entries(expected).some(([name, value]) => actual[name] !== value)
    )
        throw new Problem(
            "Cannot preserve every value in the secrets file. The file was not changed."
        );

    return after;
};

const read = <A>(from: () => A): A => {
    try {
        return from();
    } catch (error) {
        throw new Problem(
            error instanceof Error ? error.message : String(error)
        );
    }
};

/** The secrets of the file in `directory`, by name. */
export const storedSecrets = (directory: string): ReadonlyMap<string, string> =>
    read(() => secretsAt(directory));

/** The environment with the secrets file under it: a variable that is already set wins. */
export const withStoredSecrets = (
    env: Readonly<Record<string, string | undefined>>,
    directory: string
) => read(() => withSecrets(env, directory));
