// The mistakes in the settings of a Source, in the words of every other config mistake. The config's own schema
// takes any settings: only the Source's kind knows which exist. A kind gives a JSON Schema of its settings, and
// this file reads the settings against it: a setting the kind does not have, one that is missing, and a value of
// the wrong type. What a kind checks beyond its JSON Schema is still found when the Source loads.
import { readFileSync } from "node:fs";
import { Predicate, Schema, type JsonSchema } from "effect";
import { schemaFaults } from "../../plugins/fault.ts";
import type { SourceKind } from "../../sources/kind.ts";
import { meant, mistakesText } from "./explain.ts";

const isFields = Schema.is(Schema.Record(Schema.String, Schema.Json));

/** The part of a JSON Schema this file reads. */
const Node = Schema.Struct({
    $ref: Schema.optionalKey(Schema.String),
    type: Schema.optionalKey(Schema.String),
    properties: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    required: Schema.optionalKey(Schema.Array(Schema.String)),
    additionalProperties: Schema.optionalKey(Schema.Json),
    items: Schema.optionalKey(Schema.Json),
    enum: Schema.optionalKey(Schema.Array(Schema.Json)),
    const: Schema.optionalKey(Schema.Json),
    anyOf: Schema.optionalKey(Schema.Array(Schema.Json)),
    oneOf: Schema.optionalKey(Schema.Array(Schema.Json)),
});

type Node = typeof Node.Type;

const decodeNode = Schema.decodeUnknownOption(Node);

/** What the settings are of, for the sentences: `a setting of a webhook Source`, `its settings`. */
interface Owner {
    /** `a webhook Source`. */
    readonly of: string;
    /** The definitions that a `$ref` of the schema names. */
    readonly definitions: Readonly<Record<string, Schema.Json>>;
}

const node = (schema: Schema.Json | undefined, owner: Owner): Node => {
    const read = decodeNode(schema);

    if (read._tag === "None") return {};

    const name = /^#\/\$defs\/(.+)$/.exec(read.value.$ref ?? "")?.[1];

    return name === undefined
        ? read.value
        : node(owner.definitions[name], owner);
};

/** The owner of a whole JSON Schema, with the Schema's top node. */
const ownerOf = (
    schema: JsonSchema.JsonSchema,
    of: string
): Owner & { readonly root: Node } => {
    const read = Schema.decodeUnknownOption(Schema.Json)(schema);
    const whole = read._tag === "None" ? {} : read.value;

    const definitions =
        isFields(whole) && isFields(whole["$defs"]) ? whole["$defs"] : {};

    const owner = { of, definitions };

    return { ...owner, root: node(whole, owner) };
};

const TYPES: ReadonlyMap<
    string,
    readonly [string, (value: Schema.Json) => boolean]
> = new Map([
    ["string", ["a text", Predicate.isString]],
    ["number", ["a number", Predicate.isNumber]],
    ["integer", ["a whole number", Number.isInteger]],
    ["boolean", ["true or false", Predicate.isBoolean]],
    ["array", ["a list", Array.isArray]],
    ["object", ["an object", isFields]],
]);

/** What a value is, in words. A text is not shown: a setting may hold a secret. */
const described = (value: Schema.Json): string => {
    if (Predicate.isString(value)) return "a text";

    if (Predicate.isNumber(value)) return `the number ${value}`;

    if (Array.isArray(value)) return "a list";

    return isFields(value) ? "an object" : String(value);
};

const chosen = (values: ReadonlyArray<Schema.Json>): string =>
    `one of ${values.map((value) => JSON.stringify(value)).join(", ")}`;

/** The mistakes of one value against its schema, one line each. `place` is where the value is in the config. */
const mistakes = (
    schema: Node,
    value: Schema.Json,
    place: string,
    owner: Owner
): ReadonlyArray<string> => {
    const forms = schema.anyOf ?? schema.oneOf;

    // A value that may have one of several forms: the mistakes of the form it is nearest to.
    if (forms !== undefined && forms.length > 0)
        return forms
            .map((form) => mistakes(node(form, owner), value, place, owner))
            .reduce((best, lines) =>
                lines.length < best.length ? lines : best
            );

    const allowed =
        schema.enum ??
        (schema.const === undefined ? undefined : [schema.const]);

    if (allowed !== undefined && !Predicate.isObjectOrArray(value))
        return allowed.includes(value)
            ? []
            : [
                  `\`${place}\` must be ${allowed.length === 1 ? JSON.stringify(allowed[0]) : chosen(allowed)}, and it is ${described(value)}.`,
              ];

    const type = TYPES.get(schema.type ?? "");

    if (type !== undefined && !type[1](value))
        return [
            `\`${place}\` must be ${type[0]}, and it is ${described(value)}.`,
        ];

    if (Array.isArray(value))
        return value.flatMap((item, index) =>
            mistakes(
                node(schema.items, owner),
                item,
                `${place}[${index}]`,
                owner
            )
        );

    if (!isFields(value) || schema.properties === undefined) return [];

    const known = Object.keys(schema.properties);
    const settings = `${known.join(", ") || "none"}`;

    return [
        ...Object.entries(value).flatMap(([key, inner]) => {
            if (Object.hasOwn(schema.properties ?? {}, key))
                return mistakes(
                    node(schema.properties?.[key], owner),
                    inner,
                    `${place}.${key}`,
                    owner
                );

            if (schema.additionalProperties !== false) return [];

            const close = meant(key, known);

            return [
                `\`${place}.${key}\` is not a setting of ${owner.of}.${close === undefined ? "" : ` Did you mean \`${close}\`?`} Its settings are: ${settings}.`,
            ];
        }),
        ...(schema.required ?? []).flatMap((key) =>
            Object.hasOwn(value, key)
                ? []
                : [`\`${place}.${key}\` is missing: ${owner.of} needs it.`]
        ),
    ];
};

/**
 * The mistakes of some settings against the JSON Schema that describes them, one plain line each. `place` is
 * where the settings are in the config (`sources.ci.settings`), and `of` whose they are (`a webhook Source`).
 */
export const settingsMistakes = (
    schema: JsonSchema.JsonSchema,
    value: Schema.Json,
    place: string,
    of: string
): ReadonlyArray<string> => {
    const owner = ownerOf(schema, of);

    return mistakes(owner.root, value, place, owner);
};

const PLACE = /^`([^`]+)`/;

/**
 * The mistakes of settings that their Schema refused, one plain line each, every one with its place in the config:
 * first what the JSON Schema of the settings shows (`settingsMistakes`), then what only the Schema's own checks
 * find, such as a number under its minimum. `schema` is absent for a Schema that has no JSON Schema.
 */
export const refusedSettingsMistakes = (
    schema: JsonSchema.JsonSchema | undefined,
    error: Schema.SchemaError,
    value: Readonly<Record<string, Schema.Json>>,
    place: string,
    of: string
): ReadonlyArray<string> => {
    const lines =
        schema === undefined ? [] : settingsMistakes(schema, value, place, of);

    const told = (at: string) =>
        lines.some((line) => PLACE.exec(line)?.[1] === at);

    const more = schemaFaults(error, value, [`a setting of ${of}`, "settings"])
        .map((fault) =>
            PLACE.test(fault)
                ? fault.replace(
                      PLACE,
                      (_all, at: string) => `\`${place}.${at}\``
                  )
                : `\`${place}\`: ${fault}`
        )
        .filter((fault) => !told(PLACE.exec(fault)?.[1] ?? ""));

    return [...lines, ...more];
};

/** One setting that a JSON Schema of settings knows, for a list a person reads. */
export interface KnownSetting {
    /** The key, with a dot for a setting inside another: `retry.limit`. */
    readonly key: string;
    /** What the value must be, in words: `a text`, `a number`, `one of "eu", "us"`. */
    readonly type: string;
    readonly required: boolean;
    /** Whether `value` holds it. */
    readonly set: boolean;
}

const NOT_FINITE = chosen(["Infinity", "-Infinity", "NaN"]);

const typeWords = (schema: Node, owner: Owner): string => {
    const forms = schema.anyOf ?? schema.oneOf;

    if (forms !== undefined && forms.length > 0) {
        const words = [
            ...new Set(
                forms.map((form) => typeWords(node(form, owner), owner))
            ),
        ];

        // A Schema's number also takes the texts "Infinity" and "NaN" in JSON. No person writes them as a setting.
        return words
            .filter(
                (word) => !words.includes("a number") || word !== NOT_FINITE
            )
            .join(" or ");
    }

    const allowed =
        schema.enum ??
        (schema.const === undefined ? undefined : [schema.const]);

    if (allowed !== undefined)
        return allowed.length === 1
            ? JSON.stringify(allowed[0])
            : chosen(allowed);

    return TYPES.get(schema.type ?? "")?.[0] ?? "any value";
};

const known = (
    schema: Node,
    value: Schema.Json | undefined,
    prefix: string,
    required: boolean,
    owner: Owner
): ReadonlyArray<KnownSetting> =>
    Object.entries(schema.properties ?? {}).flatMap(([name, inner]) => {
        const read = node(inner, owner);
        const held = isFields(value) ? value[name] : undefined;
        const needed = required && (schema.required ?? []).includes(name);

        return [
            {
                key: `${prefix}${name}`,
                type: typeWords(read, owner),
                required: needed,
                set: held !== undefined,
            },
            ...known(read, held, `${prefix}${name}.`, needed, owner),
        ];
    });

/**
 * Every setting that a JSON Schema of settings knows, in the Schema's order: its type in words, whether it is
 * required, and whether `value` holds it. A setting inside an optional one is not required.
 */
export const knownSettings = (
    schema: JsonSchema.JsonSchema,
    value: Schema.Json
): ReadonlyArray<KnownSetting> => {
    const owner = ownerOf(schema, "");

    return known(owner.root, value, "", true, owner);
};

/** A plugin whose settings have a JSON Schema: what the check of `pluginSettings` needs to know of it. */
export interface SettingsOwner {
    readonly name: string;
    readonly settingsSchema?: JsonSchema.JsonSchema | undefined;
}

/**
 * The mistakes in the `pluginSettings` of a config, with the plugins that are loaded, in the words of every other
 * config mistake. A plugin that gives no schema of its settings has no line here: loading it says what is wrong.
 */
export const pluginSettingsMistakes = (
    pluginSettings: Schema.Json | undefined,
    plugins: ReadonlyArray<SettingsOwner>
): ReadonlyArray<string> =>
    plugins.flatMap((plugin) => {
        if (plugin.settingsSchema === undefined) return [];

        const all = isFields(pluginSettings) ? pluginSettings : {};

        return settingsMistakes(
            plugin.settingsSchema,
            Object.hasOwn(all, plugin.name) ? (all[plugin.name] ?? {}) : {},
            `pluginSettings.${plugin.name}`,
            `the plugin ${plugin.name}`
        );
    });

/**
 * The mistakes in the settings of every Source of a config, with the kinds that are loaded. `sources` is the
 * `sources` of the file as it is written, so that no line can show a secret. A Source of a kind that is not
 * there, or that gives no schema of its settings, has no line here: loading it says what is wrong.
 */
export const sourceSettingsMistakes = (
    sources: Schema.Json | undefined,
    kinds: ReadonlyArray<SourceKind>
): ReadonlyArray<string> =>
    Object.entries(isFields(sources) ? sources : {}).flatMap(([id, entry]) => {
        const kind = isFields(entry)
            ? kinds.find((known) => known.kind === entry["kind"])
            : undefined;

        if (!isFields(entry) || kind?.settingsSchema === undefined) return [];

        return settingsMistakes(
            kind.settingsSchema,
            entry["settings"] ?? {},
            `sources.${id}.settings`,
            `a ${kind.kind} Source`
        );
    });

/**
 * The message for the mistakes in the Source settings of the config `file`, as every command prints the mistakes
 * of a config. Nothing when there is none, or when the file cannot be read as JSON (reading the config says that).
 */
export const sourceSettingsProblem = (
    file: string,
    kinds: ReadonlyArray<SourceKind>
): string | undefined => {
    try {
        const raw = Schema.decodeUnknownSync(
            Schema.fromJsonString(Schema.Json)
        )(readFileSync(file, "utf8"));

        const lines = sourceSettingsMistakes(
            isFields(raw) ? raw["sources"] : undefined,
            kinds
        );

        return lines.length === 0 ? undefined : mistakesText(file, lines);
    } catch {
        return undefined;
    }
};
