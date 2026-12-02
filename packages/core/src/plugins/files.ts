// Discover plugin origins and exclude disabled entries before resolving or importing them.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { Schema } from "effect";
import { discoveryOf, trustFiles, unconfiguredFiles } from "./trust/runtime.ts";

const PLUGIN_FILE = /\.(?:m?js|ts)$/;

/** A test file next to a plugin (`rota.test.mjs`). `haumea plugin test` runs it; it is never loaded as a plugin. */
export const PLUGIN_TEST_FILE = /\.test\.(?:m?js|ts)$/;

/** Whether a file name in `plugins/` is a plugin: a JavaScript or TypeScript module that is not a test. */
export const isPluginFile = (name: string): boolean =>
    PLUGIN_FILE.test(name) && !PLUGIN_TEST_FILE.test(name);

/** Disabled origins keep their display names without loading their code. */
export const DisabledPlugins = Schema.Array(
    Schema.Struct({
        name: Schema.String.annotate({
            description: "The plugin's name, for lists.",
        }),
        origin: Schema.String.annotate({
            description: "The plugin's file or package, which is not loaded.",
        }),
    })
);

const Selection = Schema.Struct({
    disabledPlugins: Schema.optionalKey(DisabledPlugins),
});

/** A disabled plugin keeps its display name and its stable file or package origin. */
export type DisabledPlugin = NonNullable<
    typeof Selection.Type.disabledPlugins
>[number];

/** Read disabled origins without requiring model settings or executing plugin code. */
export const disabledPlugins = (file: string): ReadonlyArray<DisabledPlugin> =>
    existsSync(file)
        ? (Schema.decodeUnknownSync(Schema.fromJsonString(Selection))(
              readFileSync(file, "utf8")
          ).disabledPlugins ?? [])
        : [];

/** Whether a configured entry names a file rather than a package. */
export const isPluginPath = (name: string): boolean =>
    name.startsWith(".") || isAbsolute(name);

/** A plugin's discovery record. Disabled packages need not be installed. */
export interface PluginEntry {
    readonly origin: string;
    readonly name: string;
    readonly disabled: boolean;
    readonly file?: string;
}

/** Gather configured, local and disabled origins without resolving packages. */
export const discoverPlugins = (
    file: string,
    named: ReadonlyArray<string>
): ReadonlyArray<PluginEntry> => {
    const directory = dirname(file);
    const own = join(directory, "plugins");
    const disabled = disabledPlugins(file);

    const identity = (name: string) =>
        isPluginPath(name) ? resolve(directory, name) : name;

    const origins = new Set(named.map(identity));

    if (existsSync(own))
        for (const name of readdirSync(own).sort())
            if (isPluginFile(name)) origins.add(join(own, name));

    for (const entry of disabled) origins.add(identity(entry.origin));

    return [...origins].flatMap((origin): Array<PluginEntry> => {
        const stopped = disabled.find(
            (entry) => identity(entry.origin) === origin
        );

        const name =
            stopped?.name ??
            (isPluginPath(origin)
                ? basename(origin).replace(PLUGIN_FILE, "")
                : origin);

        return [{ origin, name, disabled: stopped !== undefined }];
    });
};

/** Resolve enabled entries, or disabled entries too when requested by trust commands. */
export const pluginEntries = (
    file: string,
    named: ReadonlyArray<string>,
    includeDisabled = false
): ReadonlyArray<PluginEntry> => {
    const seen = new Set<string>();

    return discoverPlugins(file, named).flatMap((entry): Array<PluginEntry> => {
        const { origin } = entry;

        if (entry.disabled && !includeDisabled) return [entry];

        const path = isPluginPath(origin)
            ? origin
            : createRequire(file).resolve(origin);

        if (seen.has(path)) return [];
        seen.add(path);

        return [{ ...entry, file: path }];
    });
};

/** The enabled files of a config, in discovery order, for every runtime entrypoint. */
export const pluginFiles = (
    file: string,
    named: ReadonlyArray<string>
): ReadonlyArray<string> => trustFiles(file, pluginEntries(file, named));

/**
 * A discovered list with more plugin files after it, for one run. The list is discovered again with the extra
 * files, so that it has the trust record of the same setup: a setup that trusts only locked plugins refuses a
 * file that is not in its lock. Files of no setup stay files of no setup.
 */
export const withExtraFiles = (
    files: ReadonlyArray<string>,
    extra: ReadonlyArray<string>
): ReadonlyArray<string> => {
    if (extra.length === 0) return files;

    const found = discoveryOf(files);

    return found === undefined
        ? unconfiguredFiles([...files, ...extra])
        : pluginFiles(found.config, [...found.origins, ...extra]);
};
