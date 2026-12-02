// Owns editor validation of config fields and the settings of loaded Source kinds.
import { JsonSchema, Schema } from "effect";
import type { SourceKind } from "../../sources/kind.ts";
import { HaumeaConfigSchema } from "./schema.ts";

const Fields = Schema.Record(Schema.String, Schema.Json);
const parse = Schema.decodeUnknownSync(Fields);

const record = (value: Schema.Json | undefined): typeof Fields.Type =>
    Schema.is(Fields)(value) ? value : {};

const maps = new Set([
    "$defs",
    "definitions",
    "properties",
    "patternProperties",
    "dependentSchemas",
]);

const singles = new Set([
    "items",
    "additionalProperties",
    "unevaluatedProperties",
    "unevaluatedItems",
    "contains",
    "propertyNames",
    "not",
    "if",
    "then",
    "else",
]);

const lists = new Set(["anyOf", "oneOf", "allOf", "prefixItems"]);

// Only visit schemas: examples, defaults and const values are instance values.
const settingsAt = (
    value: Schema.Json,
    path: string,
    numeric = false
): Schema.Json => {
    if (typeof value === "boolean") return value;
    const node = record(value);
    const result: Record<string, Schema.Json> = {};

    for (const [key, item] of Object.entries(node)) {
        if (key === "$ref" && typeof item === "string" && item.startsWith("#"))
            result[key] = `${path}${item.slice(1)}`;
        else if (maps.has(key))
            result[key] = Object.fromEntries(
                Object.entries(record(item)).map(([name, child]) => [
                    name,
                    settingsAt(child, path),
                ])
            );
        else if (singles.has(key)) result[key] = settingsAt(item, path);
        else if (lists.has(key) && Array.isArray(item)) {
            const numbers = item.some(
                (part) => record(part)["type"] === "number"
            );

            result[key] = item.map((child) => settingsAt(child, path, numbers));
        } else result[key] = item;
    }

    const strings =
        node["type"] === "string" ||
        (Array.isArray(node["type"]) && node["type"].includes("string")) ||
        typeof node["const"] === "string" ||
        (Array.isArray(node["enum"]) &&
            node["enum"].some((item) => typeof item === "string"));

    if (!strings) return result;

    // Effect encodes non-finite numbers as these strings; they are not string settings.
    if (
        numeric &&
        JSON.stringify(node["enum"]) ===
            JSON.stringify(["Infinity", "-Infinity", "NaN"])
    )
        return result;

    const wrapped: Record<string, Schema.Json> = {};
    wrapped["anyOf"] = [result, { type: "string", pattern: "^env\\??:" }];

    if (node["description"] !== undefined)
        wrapped["description"] = node["description"];

    return wrapped;
};

/**
 * `value` with each description that sits alone in an `allOf` moved onto its node. A description of a key (a plain
 * number has no other place for one) comes out of Effect that way, and editors show only a node's own description.
 */
const lifted = (value: Schema.Json): Schema.Json => {
    if (Array.isArray(value)) return value.map(lifted);

    if (!Schema.is(Fields)(value)) return value;

    const node = Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, lifted(item)])
    );

    const parts = node["allOf"];
    const only = Array.isArray(parts) && parts.length === 1 ? parts[0] : {};
    const said = record(only)["description"];

    if (Object.keys(record(only)).length !== 1 || said === undefined)
        return node;

    const { allOf: _moved, ...rest } = node;

    return { description: said, ...rest };
};

/** Build a self-contained Draft 2020-12 schema. Unknown kinds keep open settings. */
export const configJsonSchema = (
    kinds: ReadonlyArray<SourceKind> = []
): JsonSchema.JsonSchema => {
    const document = Schema.toJsonSchemaDocument(HaumeaConfigSchema, {
        onExcessProperty: "error",
    });

    const definitions = { ...record(lifted(parse(document.definitions))) };

    const properties = record(
        record(lifted(parse(document.schema)))["properties"]
    );

    const sources = record(properties["sources"]);
    const entry = record(sources["additionalProperties"]);
    const fields = record(entry["properties"]);
    const names: Array<string> = [];
    const branches: Array<JsonSchema.JsonSchema> = [];

    for (const kind of kinds) {
        if (kind.settingsSchema === undefined) continue;
        let name = `source_${names.length}`;

        while (Object.hasOwn(definitions, name)) name = `_${name}`;
        const path = `#/$defs/${name}`;
        definitions[name] = settingsAt(parse(kind.settingsSchema), path);
        names.push(kind.kind);
        branches.push({
            ...entry,
            properties: {
                ...fields,
                kind: { const: kind.kind, description: kind.description },
                settings: {
                    $ref: path,
                    description: `The settings of a ${kind.kind} Source.`,
                },
            },
        });
    }

    // Const branches let editors select settings and completions from the kind already entered.
    if (branches.length > 0)
        branches.push({
            ...entry,
            properties: {
                ...fields,
                kind: {
                    type: "string",
                    not: { enum: names },
                    description:
                        "A Source kind of a plugin whose settings this schema does not know.",
                },
            },
        });

    return {
        ...document.schema,
        properties: {
            ...properties,
            sources: {
                ...sources,
                additionalProperties:
                    branches.length === 0 ? entry : { oneOf: branches },
            },
        },
        $schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12,
        $defs: definitions,
    };
};
