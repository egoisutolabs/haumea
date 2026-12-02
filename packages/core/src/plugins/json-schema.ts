// Owns a tool's `parameters` written as a plain JSON Schema object: the check at load that the object uses only
// the small subset the host can check, and the check of a call's arguments against it. Anything outside the
// subset is refused at load, so no argument is ever passed unchecked.
import { Predicate, type Schema } from "effect";

/** A JSON Schema of the subset, as a plain object. */
export type PlainJsonSchema = Readonly<Record<string, Schema.Json>>;

const TYPES = ["object", "string", "number", "integer", "boolean", "array"];

const KEYWORDS = [
    "type",
    "properties",
    "required",
    "enum",
    "items",
    "minimum",
    "maximum",
    "additionalProperties",
    "description",
    "title",
];

const USE_INSTEAD =
    "For more than that, write the arguments with haumea.args or haumea.Schema.";

const at = (path: string): string => (path === "" ? "it" : `\`${path}\``);

const child = (path: string, key: string): string =>
    path === "" ? key : `${path}.${key}`;

/** A JSON value or a place where none is. */
type Node = Schema.Json | undefined;

const isRecord = (value: Node): value is PlainJsonSchema =>
    Predicate.isObject(value) && !Array.isArray(value);

/** Why one node of the schema is outside the subset, or nothing. `path` is its place, as the author wrote it. */
const nodeFault = (schema: Node, path: string): string | undefined => {
    if (!isRecord(schema)) return `${at(path)} must be a JSON Schema object.`;

    const unknown = Object.keys(schema).find((key) => !KEYWORDS.includes(key));

    if (unknown !== undefined)
        return `${at(child(path, unknown))} is a keyword the host does not check. It checks: ${KEYWORDS.join(", ")}. ${USE_INSTEAD}`;

    const { type, properties, required, items } = schema;

    if (schema["enum"] !== undefined) {
        const words = schema["enum"];

        if (!Array.isArray(words) || words.length === 0)
            return `${at(child(path, "enum"))} must be a list with at least one value.`;
    } else if (!Predicate.isString(type) || !TYPES.includes(type))
        return `${at(child(path, "type"))} must be one of: ${TYPES.join(", ")}. ${USE_INSTEAD}`;

    for (const bound of ["minimum", "maximum"])
        if (schema[bound] !== undefined && !Predicate.isNumber(schema[bound]))
            return `${at(child(path, bound))} must be a number.`;

    if (
        schema["additionalProperties"] !== undefined &&
        !Predicate.isBoolean(schema["additionalProperties"])
    )
        return `${at(child(path, "additionalProperties"))} must be true or false. ${USE_INSTEAD}`;

    if (
        required !== undefined &&
        !(Array.isArray(required) && required.every(Predicate.isString))
    )
        return `${at(child(path, "required"))} must be a list of names.`;

    if (properties !== undefined) {
        if (!isRecord(properties))
            return `${at(child(path, "properties"))} must be an object of schemas by name.`;

        for (const [name, inner] of Object.entries(properties)) {
            const found = nodeFault(
                inner,
                child(child(path, "properties"), name)
            );

            if (found !== undefined) return found;
        }
    }

    return items === undefined
        ? undefined
        : nodeFault(items, child(path, "items"));
};

/**
 * Why a plain JSON Schema cannot be a tool's `parameters`, or nothing: it must describe an object, and use only
 * the keywords the host checks.
 */
export const jsonSchemaFault = (schema: PlainJsonSchema): string | undefined =>
    schema["type"] === "object"
        ? nodeFault(schema, "")
        : `its JSON Schema must have "type": "object": a tool takes its arguments by name. ${USE_INSTEAD}`;

const typeFits = (type: Node, value: Node): boolean => {
    switch (type) {
        case "object":
            return isRecord(value);
        case "string":
            return Predicate.isString(value);
        case "number":
            return Predicate.isNumber(value) && Number.isFinite(value);
        case "integer":
            return Number.isInteger(value);
        case "boolean":
            return Predicate.isBoolean(value);
        case "array":
            return Array.isArray(value);
        default:
            return true;
    }
};

const article = (type: Node): string =>
    type === "object" || type === "integer" || type === "array"
        ? `an ${String(type)}`
        : `a ${String(type)}`;

/**
 * Why a value does not fit a schema of the subset, in one sentence with the place, or nothing. The schema passed
 * `jsonSchemaFault` at load.
 */
export const jsonValueFault = (
    schema: PlainJsonSchema,
    value: Node,
    path = ""
): string | undefined => {
    const words = schema["enum"];

    if (Array.isArray(words))
        return words.some((word) => word === value)
            ? undefined
            : `${at(path)} must be one of: ${words.map((word) => JSON.stringify(word)).join(", ")}.`;

    if (!typeFits(schema["type"], value))
        return `${at(path)} must be ${article(schema["type"])}.`;

    const { minimum, maximum, properties, items } = schema;

    if (Predicate.isNumber(value)) {
        if (Predicate.isNumber(minimum) && value < minimum)
            return `${at(path)} must be at least ${minimum}.`;

        if (Predicate.isNumber(maximum) && value > maximum)
            return `${at(path)} must be at most ${maximum}.`;
    }

    if (Array.isArray(value) && isRecord(items))
        for (const [index, item] of value.entries()) {
            const found = jsonValueFault(items, item, `${path}[${index}]`);

            if (found !== undefined) return found;
        }

    if (!isRecord(value)) return undefined;

    const known = isRecord(properties) ? properties : {};

    const required = Array.isArray(schema["required"])
        ? schema["required"]
        : [];

    const missing = required.find(
        (name) => Predicate.isString(name) && !Object.hasOwn(value, name)
    );

    if (missing !== undefined)
        return `${at(child(path, String(missing)))} is missing.`;

    for (const [name, inner] of Object.entries(value)) {
        const rule = known[name];

        if (rule === undefined) {
            if (schema["additionalProperties"] === false)
                return `${at(child(path, name))} is not an argument here. The arguments are: ${Object.keys(known).join(", ") || "none"}.`;

            continue;
        }

        // The load checked every node of the schema, so a property's rule is a schema node.
        const found = isRecord(rule)
            ? jsonValueFault(rule, inner, child(path, name))
            : undefined;

        if (found !== undefined) return found;
    }

    return undefined;
};
