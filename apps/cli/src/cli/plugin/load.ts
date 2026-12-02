// Load the plugins of a setup and run a plugin's command: the settings and the secrets a plugin is handed, the
// context its command gets, and the one error boundary around loading and running.
import {
    resolveEnv,
    configReferences,
    type EnvReference,
    type PlacedReference,
} from "@haumea/core/app/config/env.ts";
import type { CommandContext } from "@haumea/core/plugins/command.ts";
import type { LoadedPlugin } from "@haumea/core/plugins/loaded.ts";
import { pluginFiles, discoverPlugins } from "@haumea/core/plugins/files.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import { commandRedactorOf } from "@haumea/core/plugins/redact/registry.ts";
import {
    handedBy,
    type Handed,
    type SourceKinds,
} from "@haumea/core/plugins/redact/handed.ts";
import type {
    MissingSecrets,
    PluginSettings,
} from "@haumea/core/plugins/settings.ts";
import { ran } from "@haumea/core/plugins/work.ts";
import { Schema, Predicate, Effect } from "effect";
import { BUNDLED } from "../../bundled.ts";
import { Problem, paths, type Context, setupOf } from "../context.ts";
import { RESERVED } from "../host-commands.ts";
import {
    withStoredSecrets,
    Fields,
    fieldsAt,
    readSetup,
    storedSecrets,
} from "../setup-file.ts";

/** Keep command Problems intact and explain unexpected failures once. */
export const pluginAction = async <T>(
    action: () => T | Promise<T>
): Promise<T> => {
    try {
        return await action();
    } catch (error) {
        if (error instanceof Problem) throw error;
        throw new Problem(
            error instanceof Error ? error.message : String(error)
        );
    }
};

/** Supply setup access without writing secrets or decoding unrelated config fields. */
export const commandContext = (context: Context): CommandContext => {
    const { config, directory } = paths(context);
    const secrets = withStoredSecrets(context.env, directory);
    const setup = readSetup(config) ?? {};

    return {
        say: context.say,
        env: context.env,
        cwd: context.cwd,
        config,
        secrets,
        settings: (sourceId) => {
            const sources = fieldsAt(setup, "sources");

            if (!Object.hasOwn(sources, sourceId)) return undefined;
            const source = fieldsAt(sources, sourceId);

            if (source["settings"] === undefined) return undefined;
            const resolved = resolveEnv(fieldsAt(source, "settings"), secrets);

            if (resolved.missing.length > 0)
                throw new Problem(
                    `Source ${sourceId} needs secrets: ${resolved.missing.join(", ")}.`
                );

            return Schema.decodeUnknownSync(Fields)(resolved.value);
        },
    };
};

/** Resolved settings, with what the worker of an isolated probe needs to know who was handed which secret. */
export interface ResolvedPluginSettings {
    readonly settings: PluginSettings;
    /** The secrets that a plugin's settings name and that are not set, by plugin: that plugin does not load. */
    readonly missing: MissingSecrets;
    /** The env references of the whole config, each with the place of its setting. */
    readonly references: ReadonlyArray<PlacedReference>;
    /** The kind of each Source instance: a plugin holds the settings of the instances of its kinds. */
    readonly sources: SourceKinds;
}

const referencesOf = (context: Context): ReadonlyArray<PlacedReference> =>
    configReferences(
        readSetup(paths(context).config) ?? {},
        commandContext(context).secrets
    );

/**
 * Every secret a plugin command of this setup can hold: the env references of the whole config (Sources, tool
 * servers, models, plugin settings), as startup reads them, and each stored secret, since a command gets them all.
 */
const setupSecrets = (context: Context): ReadonlyArray<EnvReference> => [
    ...referencesOf(context),
    ...[...storedSecrets(paths(context).directory)].map(([name, value]) => ({
        name,
        value,
    })),
];

/**
 * Decode the settings map and resolve its secret references before building plugin parts. Each plugin's entry is
 * resolved by itself: a secret that is not set stops the plugin that names it, and no other.
 */
export const pluginSettings = (context: Context): ResolvedPluginSettings => {
    const setup = readSetup(paths(context).config) ?? {};
    const { secrets } = commandContext(context);

    const entries = Object.entries(fieldsAt(setup, "pluginSettings")).map(
        ([name, entry]) => [name, resolveEnv(entry, secrets)] as const
    );

    return {
        settings: Schema.decodeUnknownSync(
            Schema.Record(Schema.String, Fields)
        )(
            Object.fromEntries(
                entries.flatMap(([name, resolved]) =>
                    resolved.missing.length > 0 ? [] : [[name, resolved.value]]
                )
            )
        ),
        missing: Object.fromEntries(
            entries.flatMap(([name, resolved]) =>
                resolved.missing.length > 0 ? [[name, resolved.missing]] : []
            )
        ),
        references: referencesOf(context),
        sources: Object.fromEntries(
            Object.entries(fieldsAt(setup, "sources")).flatMap(([id, entry]) =>
                Predicate.isObject(entry) && Predicate.isString(entry["kind"])
                    ? [[id, { kind: entry["kind"] }]]
                    : []
            )
        ),
    };
};

/**
 * Who was handed which secret in this setup: each plugin its own settings and the settings of its Sources, and a
 * command every secret of the setup on top.
 */
const setupHanded = (
    context: Context,
    resolved: ResolvedPluginSettings
): Handed =>
    handedBy(resolved.references, resolved.sources, setupSecrets(context));

/** Read the configured names without dropping entries that are not strings. */
export const pluginNames = (setup: Fields): ReadonlyArray<string> =>
    Schema.decodeUnknownSync(Schema.Array(Schema.String))(
        setup["plugins"] ?? []
    );

/** Load every bundled and configured plugin, reserving the host's command names. */
export const pluginsOf = async (
    context: Context,
    reserved: ReadonlySet<string> = RESERVED,
    build = false
): Promise<ReadonlyArray<LoadedPlugin>> =>
    pluginAction(async () => {
        const { config } = paths(context);
        const named = pluginNames(readSetup(config) ?? {});
        const resolved = build ? pluginSettings(context) : undefined;

        return await Effect.runPromise(
            loadPlugins({
                files: pluginFiles(config, named),
                bundled: BUNDLED,
                reserved,
                settings: resolved?.settings,
                missing: resolved?.missing,
                // A listing builds no configured part and hands out no secret, so it reads none.
                handed:
                    resolved === undefined
                        ? undefined
                        : setupHanded(context, resolved),
            })
        );
    });

/**
 * The plugins of a setup as fully as a command can know them: each plugin with settings is built when its
 * settings resolve, so its tools and its Source kinds are known as `haumea plugin check` knows them. When one
 * cannot be built (a secret is not set, or a setting is missing), every plugin is listed instead, and the ones
 * with settings say `settingsPending`: their parts are then not known, which is not the same as absent.
 */
export const setupPlugins = async (
    context: Context,
    reserved: ReadonlySet<string> = RESERVED
): Promise<ReadonlyArray<LoadedPlugin>> =>
    (await pluginsOf(context, reserved, true).catch(() => undefined)) ??
    (await pluginsOf(context, reserved));

/** How the line of a plugin starts whose commands need its settings. */
const NEEDS_SETTINGS = "its commands are listed only with its settings";

/**
 * Why the commands of a plugin with settings are not listed: the secret its settings name that has no value, or
 * what its settings lack. `resolved` is absent when the secrets could not be read at all.
 */
const pendingReason = (
    plugin: LoadedPlugin,
    resolved: ResolvedPluginSettings | undefined
): string => {
    const start = `${plugin.name}: ${NEEDS_SETTINGS}`;
    const unset = resolved?.missing[plugin.name] ?? [];

    if (unset.length > 0)
        return `${start}, and ${unset.length === 1 ? `the secret ${unset[0] ?? ""} is` : `the secrets ${unset.join(", ")} are`} not set. Set ${unset.length === 1 ? "it" : "each"}: haumea secret set ${unset[0] ?? ""}`;

    const faults =
        resolved === undefined
            ? []
            : (plugin.settingsFaults?.(resolved.settings[plugin.name] ?? {}) ??
              []);

    return faults.length === 0
        ? `${start}. Run \`haumea plugin check\` to see what it adds.`
        : `${start}, and they are not complete: ${faults.join(" ")} See them with \`haumea plugin settings ${plugin.name}\`.`;
};

const resolvedOrNothing = (
    context: Context
): ResolvedPluginSettings | undefined => {
    try {
        return pluginSettings(context);
    } catch {
        return undefined;
    }
};

/**
 * Show plugin commands after the host's help. A plugin with settings is built when its settings resolve: the
 * secrets file and the environment are there, and nobody is asked. When a plugin cannot be built, the commands of
 * the others are still listed, with one line that says what that plugin lacks.
 */
export const pluginHelp = async (
    context: Context,
    reserved: ReadonlySet<string> = RESERVED
): Promise<void> => {
    try {
        const plugins = await setupPlugins(context, reserved);
        const commands = plugins.flatMap((plugin) => plugin.commands);
        const pending = plugins.filter((plugin) => plugin.settingsPending);

        if (pending.length > 0) {
            const resolved = resolvedOrNothing(context);

            for (const plugin of pending)
                context.say(pendingReason(plugin, resolved));
        }

        if (commands.length > 0)
            context.say(
                [
                    "\nPlugin commands:",
                    ...commands.map(
                        (entry) =>
                            `  haumea ${entry.name}  ${entry.description}`
                    ),
                ].join("\n")
            );
    } catch (error) {
        context.say(
            `Plugin commands could not load: ${error instanceof Error ? error.message : String(error)}`
        );
    }
};

/** Run a plugin command when its first word matches. Rejections become command failures. */
export const pluginCommand = async (
    context: Context,
    name: string,
    words: ReadonlyArray<string>,
    reserved: ReadonlySet<string> = RESERVED
): Promise<boolean> => {
    const plugins = await pluginsOf(context, reserved, true);

    const owner = plugins.find((plugin) =>
        plugin.commands.some((entry) => entry.name === name)
    );

    const found = owner?.commands.find((entry) => entry.name === name);

    if (found === undefined || owner === undefined) return false;

    await pluginAction(async () => {
        try {
            await Effect.runPromise(
                ran(() => found.run(words, commandContext(context))).pipe(
                    Effect.mapError((failure) =>
                        failure.cause instanceof Error
                            ? failure.cause
                            : new Error(String(failure.cause))
                    )
                )
            );
        } catch (error) {
            throw new Error(
                commandRedactorOf(owner)(
                    error instanceof Error ? error.message : String(error)
                )
            );
        }
    });

    return true;
};

/** Include configured, local and disabled origins in core discovery order. */
export const checkOrigins = (context: Context): ReadonlyArray<string> =>
    discoverPlugins(paths(context).config, pluginNames(setupOf(context))).map(
        (entry) => entry.origin
    );
