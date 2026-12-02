// Owns a plugin's private data directory and the small JSON stores in it. The directory is the plugin's own
// convenience: it is not haumea's durable state, it has no transaction with the Journal, and no host rule reads
// it. One process writes a store; any number may read it, also the `haumea` command while haumea serves.
import { Predicate, type Schema } from "effect";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    renameSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { stateFile } from "../app/home.ts";

/** A named store of JSON values in a plugin's data directory. Every call reads or writes the file. */
export interface StoreFile {
    /** The value of a key, or nothing. */
    readonly get: (key: string) => Schema.Json | undefined;
    /** Set a key. The file is replaced in one step: a reader sees the old file or the new one, never a half. */
    readonly set: (key: string, value: Schema.Json) => void;
    /** Remove a key. Answers whether it was there. */
    readonly delete: (key: string) => boolean;
    /** Every key with its value, in the order they were first set. */
    readonly entries: () => ReadonlyArray<readonly [string, Schema.Json]>;
}

/** What one plugin gets for its own data. */
export interface PluginData {
    /** The plugin's directory. It is made, for the owner only, when this is first read. */
    readonly dir: () => string;
    /** Where the directory is, or will be. Reading this makes nothing. */
    readonly path: () => string;
    readonly store: (name: string) => StoreFile;
}

const STORE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const OWNER_DIRECTORY = 0o700;
const OWNER_FILE = 0o600;

/**
 * The name of a plugin's directory, from its file or package: `plugins/todo.mjs` gives `todo`, the package
 * `@acme/haumea-todo` gives `@acme+haumea-todo`. It is known before the plugin's function runs, so the function
 * itself can read `haumea.dataDir`.
 */
export const dataKey = (origin: string): string => {
    const name =
        origin.startsWith(".") ||
        origin.startsWith("/") ||
        /^[A-Za-z]:/.test(origin)
            ? basename(origin).replace(/\.(?:m?js|ts)$/, "")
            : origin;

    const safe = name
        .replaceAll("/", "+")
        .replaceAll(/[^A-Za-z0-9._@+-]/g, "_");

    // A name of dots only would leave the directory.
    return /^\.*$/.test(safe) ? "plugin" : safe;
};

/**
 * Where the plugins' directories are for a config file: `plugins/` next to the state file, which is
 * `state/plugins/` in a home that names no other state path.
 */
export const pluginDataRoot = (config: string): string => {
    let path: string | undefined;

    try {
        const parsed: unknown = JSON.parse(readFileSync(config, "utf8"));

        const state = Predicate.hasProperty(parsed, "state")
            ? parsed.state
            : undefined;

        if (
            Predicate.hasProperty(state, "path") &&
            Predicate.isString(state.path)
        )
            path = state.path;
    } catch {
        // A config that cannot be read fails where it is decoded. Here the default place is right.
    }

    return join(dirname(stateFile(config, path)), "plugins");
};

/** A root for the data of plugins that belong to no setup, such as a test's. It is made when first needed. */
export const temporaryDataRoot = (): (() => string) => {
    let root: string | undefined;

    return () => (root ??= mkdtempSync(join(tmpdir(), "haumea-plugin-data-")));
};

const isMissing = <Failure>(error: Failure): boolean =>
    Predicate.hasProperty(error, "code") && error.code === "ENOENT";

/** The content of a store's file. No file is an empty store; a file that is not a JSON object is an error. */
const read = (file: string): Record<string, Schema.Json> => {
    let text: string;

    try {
        text = readFileSync(file, "utf8");
    } catch (error) {
        if (isMissing(error)) return {};

        throw new Error(
            `The store file ${file} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error }
        );
    }

    let parsed: unknown;

    try {
        parsed = JSON.parse(text);
    } catch {
        parsed = undefined;
    }

    if (!Predicate.isObject(parsed) || Array.isArray(parsed))
        throw new Error(
            `The store file ${file} is not a JSON object. haumea.store writes it; move the file away to start with an empty store.`
        );

    // SAFETY: `JSON.parse` answered a plain object, so each of its values is JSON.
    return parsed as Record<string, Schema.Json>;
};

let writes = 0;

/** Replace the file in one step: the new content goes to a file next to it, which then takes its name. */
const write = (file: string, content: Record<string, Schema.Json>): void => {
    const next = `${file}.${process.pid}.${writes++}.tmp`;

    writeFileSync(next, `${JSON.stringify(content, null, 2)}\n`, {
        mode: OWNER_FILE,
    });
    renameSync(next, file);
};

/** A value as the store keeps it, or an error that names the key when it is not JSON. */
const stored = (
    store: string,
    key: string,
    value: Schema.Json
): Schema.Json => {
    let text: string | undefined;

    try {
        text = JSON.stringify(value);
    } catch {
        text = undefined;
    }

    if (text === undefined)
        throw new TypeError(
            `haumea.store("${store}"): the value of "${key}" is not JSON. Store texts, numbers, true, false, null, lists and plain objects.`
        );

    // SAFETY: the text is the JSON of the value, so reading it back gives JSON.
    return JSON.parse(text) as Schema.Json;
};

/** The data of one plugin under `root`. Nothing is made on disk until the plugin uses it. */
export const pluginData = (root: () => string, key: string): PluginData => {
    let made: string | undefined;

    const dir = (): string => {
        if (made !== undefined && existsSync(made)) return made;

        const path = join(root(), key);

        mkdirSync(path, { recursive: true, mode: OWNER_DIRECTORY });
        // `mkdir` leaves a directory that was there as it was: make it the owner's only in both cases.
        chmodSync(path, OWNER_DIRECTORY);
        made = path;

        return path;
    };

    return {
        dir,
        path: () => join(root(), key),
        store: (name) => {
            if (!Predicate.isString(name) || !STORE_NAME.test(name))
                throw new TypeError(
                    `haumea.store needs a name of lower case letters, digits, "-" and "_", at most 64 characters, such as haumea.store("todos"). It got ${JSON.stringify(name)}.`
                );

            const file = () => join(dir(), `${name}.json`);

            const checkedKey = (key: string): string => {
                if (!Predicate.isString(key))
                    throw new TypeError(
                        `haumea.store("${name}") needs a text as the key.`
                    );

                return key;
            };

            return {
                get: (key) => {
                    const content = read(file());

                    return Object.hasOwn(content, checkedKey(key))
                        ? content[key]
                        : undefined;
                },
                set: (key, value) => {
                    const content = read(file());

                    content[checkedKey(key)] = stored(name, key, value);
                    write(file(), content);
                },
                delete: (key) => {
                    const content = read(file());

                    if (!Object.hasOwn(content, checkedKey(key))) return false;

                    // A new object without the key: the stored order of the others stays.
                    write(
                        file(),
                        Object.fromEntries(
                            Object.entries(content).filter(
                                ([other]) => other !== key
                            )
                        )
                    );

                    return true;
                },
                entries: () => Object.entries(read(file())),
            };
        },
    };
};
