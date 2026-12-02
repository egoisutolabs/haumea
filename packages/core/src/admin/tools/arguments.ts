// The arguments of a tool as a person reads them, from the JSON Schema the model sees: each argument's name,
// type, whether the call needs it and the values it may have, and one example call for `haumea ask --offline`.
import { Predicate, Schema } from "effect";

const isFields = Schema.is(Schema.Record(Schema.String, Schema.Json));

/** One argument of a tool. */
export interface Argument {
    readonly name: string;
    /** `text`, `number`, `true or false`, `list`, `object`, or `any value` when the schema does not say. */
    readonly type: string;
    readonly required: boolean;
    /** The only values it may have, when the schema names them. */
    readonly values?: ReadonlyArray<Schema.Json>;
    readonly description?: string;
}

/** An argument while it is built: its optional parts are added one by one. */
type Writable<Record> = { -readonly [Key in keyof Record]: Record[Key] };

const TYPES = new Map([
    ["string", "text"],
    ["number", "number"],
    ["integer", "whole number"],
    ["boolean", "true or false"],
    ["array", "list"],
    ["object", "object"],
    ["null", "null"],
]);

const typeOf = (schema: Readonly<Record<string, Schema.Json>>): string => {
    const type = schema["type"];

    if (Predicate.isString(type)) return TYPES.get(type) ?? type;

    if (Array.isArray(type))
        return type
            .map((each) => TYPES.get(String(each)) ?? String(each))
            .join(" or ");

    return "any value";
};

const valuesOf = (
    schema: Readonly<Record<string, Schema.Json>>
): ReadonlyArray<Schema.Json> | undefined => {
    if (Array.isArray(schema["enum"])) return schema["enum"];

    return schema["const"] === undefined ? undefined : [schema["const"]];
};

/** The arguments a tool's JSON Schema names, in its order. A schema that is no object schema names none. */
export const argumentsOf = (
    parameters: Readonly<Record<string, Schema.Json>>
): ReadonlyArray<Argument> => {
    const properties = parameters["properties"];
    const required = parameters["required"];

    return Object.entries(isFields(properties) ? properties : {}).map(
        ([name, schema]): Argument => {
            const fields = isFields(schema) ? schema : {};
            const values = valuesOf(fields);
            const description = fields["description"];

            const argument: Writable<Argument> = {
                name,
                type: typeOf(fields),
                required: Array.isArray(required) && required.includes(name),
            };

            if (values !== undefined) argument.values = values;

            if (Predicate.isString(description))
                argument.description = description;

            return argument;
        }
    );
};

/** One line for an argument: `text      text, required   The text to echo.` without the padding. */
export const argumentText = (argument: Argument): string =>
    [
        argument.values === undefined
            ? argument.type
            : `one of ${argument.values.map((value) => JSON.stringify(value)).join(", ")}`,
        argument.required ? "required" : "optional",
    ].join(", ");

const SAMPLES = new Map<string, Schema.Json>([
    ["text", "text"],
    ["number", 1],
    ["whole number", 1],
    ["true or false", true],
    ["list", []],
    ["object", {}],
]);

/**
 * Arguments for one example call: every argument the call needs, with a value of its type. A value the schema
 * names (`default`, the first of `enum`) is used; any other is a placeholder to replace.
 */
export const exampleArguments = (
    parameters: Readonly<Record<string, Schema.Json>>
): Readonly<Record<string, Schema.Json>> => {
    const properties = parameters["properties"];
    const all = argumentsOf(parameters);
    const needed = all.filter((argument) => argument.required);

    // A tool that needs nothing still shows how an argument is written, when it has one.
    const shown = needed.length > 0 ? needed : all.slice(0, 1);

    return Object.fromEntries(
        shown.map((argument) => {
            const schema = isFields(properties)
                ? properties[argument.name]
                : {};

            const preset = isFields(schema) ? schema["default"] : undefined;

            return [
                argument.name,
                preset ??
                    argument.values?.[0] ??
                    SAMPLES.get(argument.type) ??
                    "value",
            ];
        })
    );
};
