// Load test plugins through the same checks as the host.
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import type { Plugin } from "../api.ts";
import type { LoadedPlugin } from "../loaded.ts";
import type { Handed } from "../redact/handed.ts";
import type { PluginSettings } from "../settings.ts";
import { unconfiguredFiles } from "../trust/runtime.ts";
import { loadPlugins, type PluginError } from "../load.ts";

/** What a test can say about the load. */
export interface LoadOptions {
    /** The name of a plugin given as a function. A file is named by its path. */
    readonly name?: string;
    /** Settings by plugin name, already resolved as at startup. Omission tests an empty config. */
    readonly settings?: PluginSettings;
    /**
     * The secrets handed to this plugin, by name: the values that the config would read from `env:NAME`
     * references in this plugin's settings or in the settings of its Sources. The host replaces them in every
     * text that the plugin hands back. Name one here, and give the same value in `settings`, to test that.
     */
    readonly secrets?: Readonly<Record<string, string>>;
    /**
     * The command words that are taken. The `haumea` command refuses a plugin command with one of its own words;
     * a test names them here to check that, as the helper does not know the command.
     */
    readonly reserved?: ReadonlySet<string>;
    /**
     * The directory that takes the place of `state/plugins/` of a home: each plugin's data directory is
     * `<dataRoot>/<the plugin's file or name>/`. The default is a new temporary directory for each load, so a
     * test that loads a plugin twice to read what the first load stored names one directory for both.
     */
    readonly dataRoot?: string;
}

/** A plugin as a test gives it: its function, its file path, or its file URL. */
export type PluginGiven = Plugin | string | URL;

/**
 * Load several plugins together, with the checks of the host's loader: a name that two of them have is a fault,
 * as in a real setup. Plugins given as functions load first, then the files. The function named `options.name`
 * is the first; another one is named `<name>-2`, `<name>-3`, unless it names itself. A plugin that does not load
 * is the Effect's failure, with every fault.
 */
export const pluginSetLoaded = (
    given: ReadonlyArray<PluginGiven>,
    options: LoadOptions = {}
): Effect.Effect<ReadonlyArray<LoadedPlugin>, PluginError> => {
    const name = options.name ?? "test-plugin";

    const secrets = Object.entries(options.secrets ?? {}).map(
        ([secret, value]) => ({ name: secret, value })
    );

    const handed: Handed = { plugin: () => secrets, command: [] };
    const functions = given.filter((plugin) => typeof plugin === "function");

    return loadPlugins({
        files: unconfiguredFiles(
            given.flatMap((plugin) =>
                typeof plugin === "function"
                    ? []
                    : [plugin instanceof URL ? fileURLToPath(plugin) : plugin]
            )
        ),
        bundled: functions.map((plugin, index) => ({
            name: index === 0 ? name : `${name}-${index + 1}`,
            plugin,
        })),
        reserved: options.reserved,
        settings: options.settings ?? {},
        handed,
        dataRoot: options.dataRoot,
    });
};

/** Load a function, a file path or a file URL, with the checks of the host's loader. */
export const pluginLoaded = (
    plugin: PluginGiven,
    options: LoadOptions = {}
): Effect.Effect<LoadedPlugin, PluginError> =>
    Effect.flatMap(pluginSetLoaded([plugin], options), ([loaded]) =>
        loaded === undefined
            ? Effect.die(new Error("The plugin loaded no parts."))
            : Effect.succeed(loaded)
    );
