// The Source kinds a setup can use: the built-in ones and those of its plugins, read without any secret. Also what
// a kind's starting setup says of an instance, for the commands that are not `haumea source`.
import { HaumeaConfigSchema } from "@haumea/core/app/config.ts";
import { sourceSettingsProblem } from "@haumea/core/app/config/settings.ts";
import { located } from "@haumea/core/app/home.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import type { LoadedPlugin } from "@haumea/core/plugins/loaded.ts";
import { KINDS } from "@haumea/core/sources/catalog.ts";
import type { SourceKind } from "@haumea/core/sources/kind.ts";
import { Effect, Predicate, Schema } from "effect";
import { BUNDLED } from "../../bundled.ts";
import { paths, Problem, setupOf, type Context } from "../context.ts";
import { RESERVED } from "../host-commands.ts";
import { setupPlugins } from "../plugin/load.ts";
import { fieldsAt, fitting } from "../setup-file.ts";

/** What a setup's plugins say of the config before any of them is built. */
export interface Known {
    /** The Source kinds: haumea's own, the bundled ones, and those of the setup's plugins. */
    readonly kinds: ReadonlyArray<SourceKind>;
    /** The plugins, each with the JSON Schema of its settings when it has one. */
    readonly plugins: ReadonlyArray<LoadedPlugin>;
}

/**
 * The kinds and the plugins that are known before the config is read in full: reading the config with them puts
 * the mistakes in the settings of a Source and of a plugin in the one list of its mistakes. A plugin with
 * settings is built when its settings resolve, so a Source kind it makes with them is known; else the plugins are
 * listed. When a plugin file does not load, only what comes with the command is known: loading the plugins says
 * what is wrong with the file.
 */
export const knownOf = async (context: Context): Promise<Known> => {
    const plugins = await setupPlugins(context).catch(() =>
        Effect.runPromise(
            loadPlugins({ files: [], bundled: BUNDLED, reserved: RESERVED })
        )
    );

    return {
        kinds: [...KINDS, ...plugins.flatMap((plugin) => plugin.sources)],
        plugins,
    };
};

/** The plugins of a setup whose config fits its Schema: a config that does not is the problem to tell first. */
const pluginsOfSetup = async (
    context: Context
): Promise<ReadonlyArray<LoadedPlugin>> => {
    const setup = setupOf(context);
    const file = paths(context).config;

    located(
        fitting(file, setup, () =>
            Schema.decodeUnknownSync(HaumeaConfigSchema, {
                onExcessProperty: "error",
                errors: "all",
            })(setup)
        ),
        file
    );

    return setupPlugins(context);
};

/**
 * Discover the kinds. A kind that a plugin makes with its settings (`haumea.configure`) is known when those
 * settings resolve; a secret that the setup has not collected yet stops no other kind from being known.
 */
export const kindsOf = async (
    context: Context
): Promise<ReadonlyArray<SourceKind>> => [
    ...KINDS,
    ...(await pluginsOfSetup(context)).flatMap((plugin) => plugin.sources),
];

/**
 * The plugins whose Source kinds a command cannot know: each has settings that do not resolve yet, so it was not
 * built. A kind that is not among the known ones may be one of theirs.
 */
export const unbuiltPlugins = async (
    context: Context
): Promise<ReadonlyArray<string>> =>
    (await pluginsOfSetup(context))
        .filter((plugin) => plugin.settingsPending)
        .map((plugin) => plugin.name);

/**
 * Refuse a config whose Source settings do not fit their kinds, in the words of every other config mistake. For
 * the commands that have the kinds: the plugins are loaded to know them.
 */
export const checkSourceSettings = async (context: Context): Promise<void> => {
    const mistaken = sourceSettingsProblem(
        paths(context).config,
        await kindsOf(context)
    );

    if (mistaken !== undefined) throw new Problem(mistaken);
};

/** The start of the secret names of an instance: its id in upper case, as `haumea source add` writes them. */
export const secretPrefix = (id: string): string =>
    id.toUpperCase().replaceAll("-", "_");

/** Who sends on a configured Source, as its kind's starting setup says it. */
export interface Senders {
    readonly kind: string;
    /** Its events come from machines only: the kind's setup says so itself (`machines: true`). */
    readonly machines: boolean;
    /**
     * The only people the kind ever names, when it brings them itself: the setup needs no person added
     * (`people: false`) and allows these ids, as the console allows the operator. Empty for any other kind.
     */
    readonly fixed: ReadonlyArray<string>;
}

/**
 * Who sends on a configured Source. Nothing for a Source the config does not have, or whose kind has no starting
 * setup.
 */
export const sendersOf = async (
    context: Context,
    id: string
): Promise<Senders | undefined> => {
    const entry = fieldsAt(setupOf(context), "sources")[id];

    const kind =
        Predicate.isObject(entry) && Predicate.isString(entry["kind"])
            ? entry["kind"]
            : undefined;

    const found = (await kindsOf(context)).find((known) => known.kind === kind);
    const setup = found?.setup?.(secretPrefix(id));

    if (kind === undefined || setup === undefined) return undefined;

    const fixed = setup.people ? [] : setup.policy.allowed.map((one) => one.id);

    return { kind, machines: setup.machines === true, fixed };
};

const Properties = Schema.Struct({
    properties: Schema.Record(Schema.String, Schema.Json),
});

/**
 * Whether a configured Source names no sender for its events although its kind can: the kind has a `sender`
 * setting, and the instance does not set it. Each event of such a Source has no sender, and no entry of the bots
 * list matches one. Nothing is known of a Source the config does not have, or of a kind without that setting.
 */
export const namesNoSender = async (
    context: Context,
    id: string
): Promise<boolean> => {
    const entry = fieldsAt(setupOf(context), "sources")[id];

    if (!Predicate.isObject(entry)) return false;

    const found = (await kindsOf(context)).find(
        (known) => known.kind === entry["kind"]
    );

    const schema = Schema.decodeUnknownOption(Properties)(
        found?.settingsSchema
    );

    const settings = entry["settings"];

    return (
        schema._tag === "Some" &&
        Object.hasOwn(schema.value.properties, "sender") &&
        !(Predicate.isObject(settings) && Object.hasOwn(settings, "sender"))
    );
};
