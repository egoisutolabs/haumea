// Owns typed settings recipes and their construction after config decoding.
import { type JsonSchema, Predicate, Schema } from "effect";
import { refusedSettingsMistakes } from "../app/config/settings.ts";
import {
    type Contribution,
    definePlugin,
    type PluginAnswer,
} from "./contribution.ts";
import { schemaFault, schemaFaults, SETTINGS, STRICT } from "./fault.ts";
import { loadedPlugin, type LoadedPlugin } from "./loaded.ts";

/** Settings entries keyed by the declared plugin name. Environment references are already resolved. */
export type PluginSettings = Readonly<
    Record<string, Readonly<Record<string, Schema.Json>>>
>;

/**
 * The secrets that the settings of a plugin name and that are not set, by plugin name. The plugin that has an
 * entry here is not built: its load fails and names the secrets.
 */
export type MissingSecrets = Readonly<Record<string, ReadonlyArray<string>>>;

/** A plugin whose parts need decoded settings. The loader can list its name without building its parts. */
export interface ConfiguredPlugin {
    readonly _tag: "haumea/ConfiguredPlugin";
    readonly name: string;
    readonly build: (
        entry: Readonly<Record<string, Schema.Json>>
    ) => Contribution;
    /**
     * Every fault of an entry against the settings Schema, in plain sentences, or none. It builds nothing, so a
     * command can ask before it writes the entry to the config.
     */
    readonly faults: (
        entry: Readonly<Record<string, Schema.Json>>
    ) => ReadonlyArray<string>;
    /** The settings Schema as JSON Schema, with its local definitions. Absent for a Schema that has none. */
    readonly schema?: JsonSchema.JsonSchema | undefined;
}

/**
 * The entry of a plugin in `pluginSettings` does not fit the plugin's settings. `mistakes` has one line for each
 * mistake, in the words and with the places of every other config mistake (`pluginSettings.pager.url`), so a
 * command lists them with the rest. No line shows a text of the entry: it may be a secret.
 */
export class SettingsMistakes extends TypeError {
    readonly mistakes: ReadonlyArray<string>;

    constructor(plugin: string, mistakes: ReadonlyArray<string>) {
        super(
            `The settings of the plugin ${plugin} do not fit: ${mistakes.join(" ")}`
        );
        this.mistakes = mistakes;
    }
}

/** The JSON Schema of a settings Schema, or nothing when the Schema cannot be written as one. */
const jsonSchemaOf = <S>(
    settings: Schema.Codec<S, Schema.Json>
): JsonSchema.JsonSchema | undefined => {
    try {
        const document = Schema.toJsonSchemaDocument(settings, {
            onExcessProperty: "error",
        });

        return { ...document.schema, $defs: document.definitions };
    } catch {
        return undefined;
    }
};

/** A settings schema and the bound parts built from its decoded value. `haumea.configure` gives all three. */
export interface PluginConfiguration<S> {
    readonly name: string;
    readonly settings: Schema.Codec<S, Schema.Json>;
    readonly make: (settings: S) => Contribution;
}

const Definition = Schema.Struct({
    name: Schema.String.check(Schema.isMinLength(1)),
    settings: Schema.declare(Schema.isSchema),
    make: Schema.declare(Predicate.isFunction),
});

const Recipe = Schema.Struct({
    _tag: Schema.Literal("haumea/ConfiguredPlugin"),
    name: Schema.String.check(Schema.isMinLength(1)),
    build: Schema.declare(Predicate.isFunction),
    faults: Schema.declare(Predicate.isFunction),
    schema: Schema.optionalKey(Schema.UndefinedOr(Schema.Any)),
});

/** Decode a plugin's config before building tools, hooks, commands, or Sources. */
export const configured = <S>(
    definition: PluginConfiguration<S>
): ConfiguredPlugin => {
    const defined = Schema.decodeUnknownResult(Definition, STRICT)(definition);

    if (defined._tag === "Failure")
        throw new TypeError(
            `\`haumea.configure({ ... })\` cannot be used: ${schemaFault(defined.failure, definition)}`
        );

    const schema = jsonSchemaOf(definition.settings);

    return {
        _tag: "haumea/ConfiguredPlugin",
        name: definition.name,
        schema,
        faults: (entry) => {
            const decoded = Schema.decodeUnknownResult(
                definition.settings,
                STRICT
            )(entry);

            return decoded._tag === "Failure"
                ? schemaFaults(decoded.failure, entry, SETTINGS)
                : [];
        },
        build: (entry) => {
            const decoded = Schema.decodeUnknownResult(
                definition.settings,
                STRICT
            )(entry);

            if (decoded._tag === "Failure")
                throw new SettingsMistakes(
                    definition.name,
                    refusedSettingsMistakes(
                        schema,
                        decoded.failure,
                        entry,
                        `pluginSettings.${definition.name}`,
                        `the plugin ${definition.name}`
                    )
                );

            return definition.make(decoded.success);
        },
    };
};

/** Whether the answer asks the loader to decode settings first. */
export const isConfigured = (
    answer: PluginAnswer | ConfiguredPlugin
): answer is ConfiguredPlugin =>
    Predicate.hasProperty(answer, "_tag") &&
    answer._tag === "haumea/ConfiguredPlugin";

const schemaPart = (
    recipe: ConfiguredPlugin
): Pick<LoadedPlugin, "settingsSchema"> =>
    recipe.schema === undefined ? {} : { settingsSchema: recipe.schema };

/** List a recipe without running it, or build and validate its parts with settings. */
export const configuredParts = (
    recipe: ConfiguredPlugin,
    settings?: PluginSettings,
    missing: MissingSecrets = {},
    dataDir?: () => string
): LoadedPlugin => {
    const checked = Schema.decodeUnknownResult(Recipe, STRICT)(recipe);

    if (checked._tag === "Failure")
        throw new TypeError(
            `a configured plugin cannot be used: ${schemaFault(checked.failure, recipe)}`
        );

    if (settings === undefined)
        return {
            ...loadedPlugin(
                recipe.name,
                definePlugin({ name: recipe.name }),
                dataDir
            ),
            settingsPending: true,
            settingsFaults: recipe.faults,
            ...schemaPart(recipe),
        };

    const unset = Object.hasOwn(missing, recipe.name)
        ? (missing[recipe.name] ?? [])
        : [];

    if (unset.length > 0)
        throw new TypeError(
            `The settings of the plugin ${recipe.name} need ${unset.length === 1 ? "the secret" : "the secrets"} ${unset.join(", ")}, which ${unset.length === 1 ? "is" : "are"} not set. Set ${unset.length === 1 ? "it" : "each"} with \`haumea secret set <NAME>\`.`
        );

    const entry = Object.hasOwn(settings, recipe.name)
        ? settings[recipe.name]
        : undefined;

    const parts = recipe.build(entry === undefined ? {} : entry);

    if (!Predicate.isObject(parts))
        throw new TypeError(
            `The plugin ${recipe.name} must make plugin parts.`
        );

    if (parts.name !== undefined && parts.name !== recipe.name)
        throw new TypeError(
            `The plugin ${recipe.name} cannot change its name to ${parts.name}.`
        );

    return {
        ...loadedPlugin(
            recipe.name,
            definePlugin({ ...parts, name: recipe.name }),
            dataDir
        ),
        settingsFaults: recipe.faults,
        ...schemaPart(recipe),
    };
};
