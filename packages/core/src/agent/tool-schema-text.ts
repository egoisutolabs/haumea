// Owns redaction of the texts of a tool's argument schema before the model reads it. A plugin's tool and a tool
// server's tool pass the same function, each with the redactor of the party that gave the schema.
import { Predicate, type Schema } from "effect";

/** Replaces the secrets of the party that gave a schema in one text of it. */
type Redactor = (text: string) => string;

// Keywords whose value is text for the model, or a value the model may send.
const TEXTS = new Set([
    "description",
    "title",
    "enum",
    "const",
    "default",
    "examples",
    "$comment",
]);

// Keywords whose value is a map from a name to a schema. The names are the tool's argument names: they stay.
const MAPS = new Set([
    "properties",
    "patternProperties",
    "$defs",
    "definitions",
    "dependentSchemas",
]);

const isRecord = (
    value: Schema.Json
): value is { readonly [key: string]: Schema.Json } =>
    Predicate.isObject(value) && !Array.isArray(value);

const texts = (value: Schema.Json, redact: Redactor): Schema.Json => {
    if (Predicate.isString(value)) return redact(value);

    if (Array.isArray(value)) return value.map((item) => texts(item, redact));

    return isRecord(value)
        ? Object.fromEntries(
              Object.entries(value).map(([key, item]) => [
                  key,
                  texts(item, redact),
              ])
          )
        : value;
};

/**
 * A JSON Schema with secrets replaced in its descriptions, titles, choices, defaults and examples. Keywords,
 * types and argument names stay. A choice that held a secret becomes its mark, so a model cannot send the secret.
 */
export const redactSchema = (
    schema: Schema.Json,
    redact: Redactor
): Schema.Json => {
    if (Array.isArray(schema))
        return schema.map((item) => redactSchema(item, redact));

    if (!isRecord(schema)) return schema;

    return Object.fromEntries(
        Object.entries(schema).map(([key, value]) => {
            if (TEXTS.has(key)) return [key, texts(value, redact)];

            if (MAPS.has(key) && isRecord(value))
                return [
                    key,
                    Object.fromEntries(
                        Object.entries(value).map(([name, item]) => [
                            name,
                            redactSchema(item, redact),
                        ])
                    ),
                ];

            return [key, redactSchema(value, redact)];
        })
    );
};
