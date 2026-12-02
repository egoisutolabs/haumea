// Owns plugin loading: `loadPlugins` imports each plugin, builds its parts, checks all of them together and
// redacts what they say; `configuredPlugins` is the layer that gives the parts to the runtime (the Source kinds
// to the registry, the tools to the Toolbox, the hooks to the tool gates). A plugin is the operator's own code: it
// runs inside haumea with all that haumea can reach, so only files of the operator's setup are loaded.
import { Context, Data, Effect, Layer, Predicate, type Schema } from "effect";
import { dirname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { HaumeaConfig } from "../app/config.ts";
import { envReferences } from "../app/config/env.ts";
import { mistakesText } from "../app/config/explain.ts";
import { sourceSettingsMistakes } from "../app/config/settings.ts";
import { ToolGates } from "../executor/tool/gates.ts";
import { KINDS } from "../sources/catalog.ts";
import { PluginKinds } from "../sources/registry.ts";
import { API, type Plugin } from "./api.ts";
import { conflicts, type Reserved } from "./conflict.ts";
import {
    dataKey,
    pluginData,
    pluginDataRoot,
    temporaryDataRoot,
} from "./data.ts";
import { apartSync } from "./declared/apart.ts";
import { faultsOf } from "./fault.ts";
import { pluginGates } from "./gates.ts";
import { withExtraFiles } from "./files.ts";
import { hostImports } from "./host-imports.ts";
import { loadedPlugin, type LoadedPlugin } from "./loaded.ts";
import { PluginNotes } from "./notes.ts";
import { joinRedactors } from "./redact.ts";
import { redactPlugin } from "./redact/bind.ts";
import {
    type Handed,
    handedBy,
    type HandedSoFar,
    handedSoFar,
    NOTHING_HANDED,
} from "./redact/handed.ts";
import {
    configuredParts,
    isConfigured,
    type MissingSecrets,
    type PluginSettings,
    SettingsMistakes,
} from "./settings.ts";
import { catalogProblem, Skills } from "./skills.ts";
import { syntaxFault } from "./syntax.ts";
import { homeSkills } from "./skills/home.ts";
import { originOfFile, preparePluginImports } from "./trust/runtime.ts";

/**
 * Plugins did not load. The message names each file and cause; the start stops. `faults` has every fault that
 * one run found, one sentence each: the message numbers them when there are several.
 */
export class PluginError extends Data.TaggedError("PluginError")<{
    readonly message: string;
    readonly faults?: ReadonlyArray<string>;
}> {}

/** One error for every fault of a load. One fault is its own sentence; several are a numbered list. */
const loadError = (faults: ReadonlyArray<string>): PluginError =>
    new PluginError({
        faults,
        message:
            faults.length === 1
                ? (faults[0] ?? "")
                : `${faults.length} problems stop the plugins from loading:\n${faults.map((fault, index) => `${index + 1}. ${fault}`).join("\n")}`,
    });

/** A plugin that comes with the command, such as `@haumea/github`, under the name a message gives it. */
export interface Bundled {
    readonly name: string;
    readonly plugin: Plugin;
}

/** Which plugins to load, and what the host gives them. */
export interface PluginLoadOptions {
    /** The plugin files of the setup. They load after the bundled plugins, in this order. */
    readonly files: ReadonlyArray<string>;
    /** The plugins that come with the command. */
    readonly bundled?: ReadonlyArray<Bundled> | undefined;
    /** The words that are commands of `haumea` itself. */
    readonly reserved?: Reserved | undefined;
    /**
     * The config's `pluginSettings`. Omit them to list configured plugins without building them. Pass a map, even
     * an empty one, for startup.
     */
    readonly settings?: PluginSettings | undefined;
    /** The secrets that a plugin's settings name and that are not set. That plugin does not load. */
    readonly missing?: MissingSecrets | undefined;
    /** Which secrets the config gives to which plugin: each plugin's texts are redacted for its own. */
    readonly handed?: Handed | undefined;
    /**
     * The directory that holds each plugin's data directory. The default is `plugins/` next to the state file
     * of the setup the files belong to, and a temporary directory for files of no setup.
     */
    readonly dataRoot?: string | undefined;
    /**
     * The config's `sources`. With them, a load that stops for a mistake in `pluginSettings` lists the mistakes in
     * the Source settings of the kinds it knows in the same list, so one run tells every config mistake.
     */
    readonly sources?: Schema.Json | undefined;
}

/**
 * The plugins, in order: the ones that come with the command, then the files of the setup, then the skills of the
 * home folder. A plugin that throws, a name that is not allowed and a name that is there already are errors, and
 * no plugin is loaded in part.
 */
export const loadPlugins = (options: PluginLoadOptions) =>
    Effect.acquireUseRelease(
        trustedImports(options.files),
        (imports) =>
            Effect.gen(function* () {
                shareHostImports(options.files, imports.config);

                for (const warning of imports.warnings)
                    yield* Effect.logWarning(warning);

                const dataRoot = dataRootOf(options, imports.config);
                const origins = pluginOrigins(options, imports.file);
                const shared = sharedData(origins, dataRoot);

                // Two plugins on one data directory would read and replace each other's stores: no plugin's
                // code runs before that is put right.
                if (shared.length > 0) return yield* loadError(shared);

                const loads: Array<Load> = [];
                const failed: Array<string> = [];
                const mistaken: Array<string> = [];

                for (const origin of origins) {
                    const load = yield* Effect.result(
                        loadOrError(origin, options, dataRoot)
                    );

                    if (load._tag === "Success") {
                        loads.push(load.success);

                        continue;
                    }

                    failed.push(...load.failure.faults);
                    mistaken.push(...load.failure.mistakes);

                    // A file that did not pass the trust check or could not be imported ends the load: no
                    // code of a later plugin runs after it. A fault of what a plugin answered does not.
                    if (load.failure.stops) break;
                }

                // A message that names parts of several plugins is redacted for the secrets of all of them.
                const redact = joinRedactors(
                    loads.map((load) => load.secrets.redact())
                );

                const home = yield* Effect.try({
                    try: () => homeSkills(imports.config),
                    catch: (error) =>
                        loadError([
                            redact(
                                error instanceof Error
                                    ? error.message
                                    : String(error)
                            ),
                        ]),
                });

                // Every fault of one run: each plugin that did not load, then what the loaded ones cannot do
                // together. The start stops on any of them.
                const faults = [
                    ...configFault(
                        imports.config,
                        mistaken,
                        options.sources,
                        loads
                    ),
                    ...failed,
                    ...togetherProblems(
                        [...loads.map((load) => load.plugin), ...home],
                        options.reserved
                    ).map(redact),
                ];

                if (faults.length > 0) return yield* loadError(faults);

                return [
                    ...loads.map((load) =>
                        redactPlugin(
                            load.plugin,
                            load.secrets.redact(),
                            load.secrets.command()
                        )
                    ),
                    ...home.map((plugin) => redactPlugin(plugin)),
                ];
            }),
        (imports) => Effect.sync(imports.release)
    );

/**
 * The mistakes in `pluginSettings` as one fault, in the words of every config mistake: the file, then one line
 * each. The Source settings of the kinds that did load are checked too, so that the list is complete.
 */
const configFault = (
    config: string | undefined,
    mistaken: ReadonlyArray<string>,
    sources: Schema.Json | undefined,
    loads: ReadonlyArray<Load>
): ReadonlyArray<string> =>
    mistaken.length === 0
        ? []
        : [
              mistakesText(config ?? "The config", [
                  ...sourceSettingsMistakes(sources, [
                      ...KINDS,
                      ...loads.flatMap((load) => load.plugin.sources),
                  ]),
                  ...mistaken,
              ]),
          ];

/** Check the files against the trust lock and make them ready to import. Released when the load ends. */
const trustedImports = (files: ReadonlyArray<string>) =>
    Effect.try({
        try: () => preparePluginImports(files),
        catch: (error) =>
            loadError([error instanceof Error ? error.message : String(error)]),
    });

/** Where the plugins of this load keep their data: the named root, the setup's, or a temporary one. */
const dataRootOf = (
    options: Pick<PluginLoadOptions, "dataRoot">,
    config: string | undefined
): (() => string) => {
    if (options.dataRoot !== undefined) {
        const root = options.dataRoot;

        return () => root;
    }

    return config === undefined
        ? temporaryDataRoot()
        : () => pluginDataRoot(config);
};

/** A file of an installed package: it resolves its imports as Node does, with its own dependencies. */
const inPackage = (file: string): boolean =>
    file.split(sep).includes("node_modules");

/**
 * Let the plugin files import the host's public entries and Effect with nothing installed (`host-imports.ts`):
 * the files of the home, and each plugin file's own folder. A package of the home is under the home's rule.
 */
const shareHostImports = (
    files: ReadonlyArray<string>,
    config: string | undefined
): void => {
    if (config !== undefined) hostImports(dirname(config));

    for (const file of files) if (!inPackage(file)) hostImports(dirname(file));
};

/** The file to import for a plugin file: itself, or its private snapshot when trust is required. */
const importTarget = (
    file: string,
    trustedFile: (file: string) => string
): string => {
    const target = trustedFile(file);

    // A snapshot of one file is a copy in another folder: its later imports get the host's entries too.
    if (target !== file && !inPackage(file)) hostImports(dirname(target));

    return target;
};

/** Where one plugin comes from: the name that messages give it, and how to get its function. */
interface PluginOrigin {
    readonly name: string;
    /** The name of the plugin's data directory, from its file or package. */
    readonly dataKey: string;
    /** The plugin comes with the command. */
    readonly bundled: boolean;
    readonly plugin: () => Promise<Plugin>;
}

const pluginOrigins = (
    options: PluginLoadOptions,
    trustedFile: (file: string) => string
): ReadonlyArray<PluginOrigin> => [
    ...(options.bundled ?? []).map((entry) => ({
        name: entry.name,
        dataKey: dataKey(entry.name),
        bundled: true,
        plugin: () => Promise.resolve(entry.plugin),
    })),
    ...options.files.map((file) => ({
        name: file,
        dataKey: dataKey(originOfFile(options.files, file)),
        bundled: false,
        plugin: () => fromFile(importTarget(file, trustedFile)),
    })),
];

/**
 * Why two plugins cannot both load: their data directories would be one. The directory is named by the file or the
 * package (`data.ts`, `dataKey`), so two files with one name in two folders meet there. Names that differ only in
 * capitals count as one: on a disk that ignores capitals they are one directory.
 */
const sharedData = (
    origins: ReadonlyArray<PluginOrigin>,
    dataRoot: () => string
): ReadonlyArray<string> => {
    const taken = new Map<string, PluginOrigin>();
    const faults: Array<string> = [];

    for (const origin of origins) {
        const other = taken.get(origin.dataKey.toLowerCase());

        if (other === undefined) {
            taken.set(origin.dataKey.toLowerCase(), origin);

            continue;
        }

        faults.push(
            `The plugins ${other.name} and ${origin.name} would share one data directory, ${join(dataRoot(), other.dataKey)}: the directory has the name of the plugin's file or package. Rename one of the two files. No plugin was loaded.`
        );
    }

    return faults;
};

/** Import a plugin file. A syntax error is told with its line and column, which Node's own error does not have. */
const imported = async (file: string): Promise<object> => {
    try {
        return await import(pathToFileURL(file).href);
    } catch (error) {
        if (error instanceof SyntaxError)
            throw new Error(syntaxFault(file, error), { cause: error });

        throw error;
    }
};

const fromFile = async (file: string): Promise<Plugin> => {
    // SAFETY: the module is the operator's file; the check below is on the one export that is used.
    const module = (await imported(file)) as {
        readonly default?: Plugin;
    };

    if (!(module.default instanceof Function))
        throw new Error("its default export is not a function");

    return module.default;
};

/** One loaded plugin, with the secrets it holds. */
interface Load {
    readonly plugin: LoadedPlugin;
    readonly secrets: HandedSoFar;
}

/** Why one plugin did not load: its faults, and whether the load must end here. */
interface LoadFailure {
    readonly faults: ReadonlyArray<string>;
    /** The mistakes in the plugin's entry of `pluginSettings`: lines of the config-mistake list, not faults. */
    readonly mistakes: ReadonlyArray<string>;
    /** The plugin's file was not trusted or not importable: nothing more is imported after it. */
    readonly stops: boolean;
}

/**
 * Load one plugin. A failure is the list of its faults: each names the plugin, with its own secrets removed from
 * the cause. The cause is the error's message, without the name of its class in front.
 */
const loadOrError = (
    origin: PluginOrigin,
    options: PluginLoadOptions,
    dataRoot: () => string
) => {
    // The secrets this one plugin holds so far: its failure is redacted for them, and no others.
    const secrets = handedSoFar(options.handed ?? NOTHING_HANDED);

    const failure =
        (stops: boolean) =>
        <Failure>(error: Failure): LoadFailure =>
            error instanceof SettingsMistakes
                ? {
                      stops,
                      faults: [],
                      mistakes: error.mistakes.map(secrets.redact()),
                  }
                : {
                      stops,
                      mistakes: [],
                      faults: faultsOf(error).map(
                          (fault) =>
                              `The plugin ${origin.name} did not load: ${secrets.redact()(fault)}`
                      ),
                  };

    return Effect.tryPromise({
        // The trust check and the import of the file.
        try: () => origin.plugin(),
        catch: failure(true),
    }).pipe(
        Effect.flatMap((run) =>
            Effect.tryPromise({
                try: async (): Promise<Load> => ({
                    plugin: await loadOne(
                        origin,
                        run,
                        options,
                        secrets,
                        dataRoot
                    ),
                    secrets,
                }),
                catch: failure(false),
            })
        )
    );
};

/**
 * Call one imported plugin and build its parts. `secrets` grows as the plugin gets them: its settings by name
 * before `make` runs with them, then the settings of its Source kinds.
 */
const loadOne = async (
    origin: PluginOrigin,
    run: Plugin,
    options: Pick<PluginLoadOptions, "settings" | "missing">,
    secrets: HandedSoFar,
    dataRoot: () => string
): Promise<LoadedPlugin> => {
    // Each plugin gets its own object: the shared parts, and a data directory that is this plugin's alone.
    const data = pluginData(dataRoot, origin.dataKey);

    // The plugin's function, `make` of its settings and every read of what they answer run in a fiber that
    // holds nothing: the loader's own fiber and its context are not what `Fiber.getCurrent()` answers there.
    const loaded = apartSync(() => {
        const answer = run(API);

        // The default export declares the plugin: it answers the parts, now. Work belongs in a part.
        if (Predicate.isPromiseLike(answer) || Effect.isEffect(answer))
            throw new TypeError(
                `its default export answered ${Effect.isEffect(answer) ? "an Effect" : "a promise"}. It must answer the parts themselves: \`export default (haumea) => haumea.plugin({ ... })\`, without \`async\`. Work that the plugin does when it starts belongs in \`layer\` or \`start\`, which are Effects.`
            );

        if (isConfigured(answer)) secrets.settings(answer.name);

        return isConfigured(answer)
            ? configuredParts(
                  answer,
                  options.settings,
                  options.missing,
                  data.dir
              )
            : loadedPlugin(origin.name, answer, data.dir);
    });

    secrets.loaded(loaded);

    // The parts of the plugin read this plugin's own data, and no other's.
    for (const host of loaded.hosts ?? []) host.bind({ data });

    const placed = { ...loaded, origin: origin.name, dataPath: data.path };

    return origin.bundled ? { ...placed, bundled: true } : placed;
};

/** Why the loaded plugins cannot work together: every fault, or none. */
const togetherProblems = (
    plugins: ReadonlyArray<LoadedPlugin>,
    reserved: Reserved | undefined
): ReadonlyArray<string> => {
    const catalog = catalogProblem(plugins);

    return [
        ...(catalog === undefined ? [] : [catalog]),
        ...conflicts(
            plugins,
            KINDS.map((kind) => kind.kind),
            reserved
        ),
    ];
};

/** What loading the plugins again gave: the new set, or every fault that stops it. */
export type Reloaded =
    | { readonly _tag: "Loaded"; readonly plugins: ReadonlyArray<LoadedPlugin> }
    | { readonly _tag: "Failed"; readonly faults: ReadonlyArray<string> };

/**
 * Load the plugins again and answer the new set or the faults, as a value. Nothing of a running set is touched:
 * no layer is rebuilt, no `start` runs and no client stops, so a caller can ask "would the new files load?"
 * at any time. It does not swap a serving process to the new set, and it cannot: see "Change a plugin while haumea runs" in
 * docs/012-plugins.md. Run it in a fresh process to see an edited file: Node keeps each module it imported.
 */
export const reloadPlugins = (
    options: PluginLoadOptions
): Effect.Effect<Reloaded> =>
    loadPlugins(options).pipe(
        Effect.map((plugins): Reloaded => ({ _tag: "Loaded", plugins })),
        Effect.catch((error) =>
            Effect.succeed<Reloaded>({
                _tag: "Failed",
                faults: error.faults ?? [error.message],
            })
        )
    );

/** The loaded plugins, for every part that reads what they add. None by default. */
export const Plugins = Context.Reference<ReadonlyArray<LoadedPlugin>>(
    "haumea/Plugins",
    { defaultValue: () => [] }
);

/**
 * The bundled plugins and the config's plugins, loaded one time: the Source kinds for the registry, the hooks for
 * the tool guard, and all the parts for whoever reads them (the Toolbox reads the tools). Each plugin's texts are
 * redacted for the env values that the config gives to that plugin.
 */
export const configuredPlugins = (
    bundled: ReadonlyArray<Bundled>,
    reserved: Reserved = new Set(),
    options: {
        /**
         * More plugin files for this run only, loaded after the config's own under the trust record of the same
         * setup. The config does not change.
         */
        readonly extraFiles?: ReadonlyArray<string>;
    } = {}
) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const config = yield* HaumeaConfig;

            const files = yield* Effect.try({
                try: () =>
                    withExtraFiles(
                        config.plugins ?? [],
                        options.extraFiles ?? []
                    ),
                catch: (error) =>
                    loadError([
                        error instanceof Error ? error.message : String(error),
                    ]),
            });

            const plugins = yield* loadPlugins({
                files,
                bundled,
                reserved,
                settings: config.pluginSettings ?? {},
                sources: config.sources,
                handed: handedBy(envReferences(config), config.sources),
                // Next to the state file, so the plugins' data moves with the state.
                dataRoot:
                    config.state?.path === undefined
                        ? undefined
                        : join(dirname(config.state.path), "plugins"),
            });

            return Layer.mergeAll(
                Layer.succeed(Plugins, plugins),
                Layer.succeed(PluginNotes, plugins),
                Layer.succeed(
                    Skills,
                    plugins.flatMap((plugin) => plugin.skills ?? [])
                ),
                Layer.succeed(ToolGates, pluginGates(plugins)),
                Layer.succeed(
                    PluginKinds,
                    plugins.flatMap((plugin) => plugin.sources)
                )
            );
        })
    );
