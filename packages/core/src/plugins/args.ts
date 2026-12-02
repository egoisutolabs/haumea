// Owns `haumea.args`: a short way to write the arguments of a tool, or the settings of a plugin, without the
// names of Effect Schema. It compiles to the same Schema the long form gives, so the model sees the same JSON
// Schema and `run` gets the same decoded value. Its types give `run` a typed argument in plain JavaScript too.
import { Effect, Predicate, Schema } from "effect";

// The shorthand, as an author writes it.

type Base = "string" | "number" | "integer" | "boolean";

/** A type by name. `[]` after it makes a list of it. */
export type ArgTypeName = Base | `${Base}[]`;

/** What one argument is: a named type, a list of the words it may be, or a Schema (also `haumea.args` again). */
export type ArgType = ArgTypeName | ReadonlyArray<string> | Schema.Top;

/** One argument with more said about it. Only `type` is needed. */
export interface ArgOptions {
    readonly type: ArgType;
    /** A list of `type`. */
    readonly list?: boolean;
    /** The model may leave the argument out. `run` then gets `undefined`, or `default` when one is given. */
    readonly optional?: boolean;
    /** The value `run` gets when the model leaves the argument out. It makes the argument optional. */
    readonly default?: Schema.Json;
    /** What the model reads about the argument. */
    readonly description?: string;
    /** The least number, the shortest text, or the fewest items of a list. */
    readonly min?: number;
    /** The greatest number, the longest text, or the most items of a list. */
    readonly max?: number;
}

/** One argument: a type, a type name with `?` for one that may be left out, or the options. */
export type ArgSpec = ArgType | `${ArgTypeName}?` | ArgOptions;

/** The arguments by name. */
export type ArgFields = { readonly [name: string]: ArgSpec };

// The type of the decoded arguments, so `run` is typed without a Schema type in sight.

type BaseValue<N> = N extends "string"
    ? string
    : N extends "number" | "integer"
      ? number
      : N extends "boolean"
        ? boolean
        : never;

type NameValue<N> = N extends `${infer Item}[]`
    ? ReadonlyArray<BaseValue<Item>>
    : BaseValue<N>;

type TypeValue<T> = T extends Schema.Top
    ? T["Type"]
    : T extends string
      ? NameValue<T>
      : T extends ReadonlyArray<infer Word>
        ? Word
        : never;

type SpecValue<S> = S extends Schema.Top
    ? S["Type"]
    : S extends `${infer Name}?`
      ? NameValue<Name>
      : S extends string
        ? NameValue<S>
        : S extends ReadonlyArray<infer Word>
          ? Word
          : S extends { readonly type: infer T }
            ? S extends { readonly list: true }
                ? ReadonlyArray<TypeValue<T>>
                : TypeValue<T>
            : never;

type MayBeAbsent<S> = S extends Schema.Top
    ? false
    : S extends `${string}?`
      ? true
      : S extends { readonly default: Schema.Json }
        ? false
        : S extends { readonly optional: true }
          ? true
          : false;

/** The value `run` gets for the arguments `F`: a key that may be left out is optional. */
export type ArgsOf<F extends ArgFields> = {
    readonly [
        K in keyof F as MayBeAbsent<F[K]> extends true ? never : K
    ]: SpecValue<F[K]>;
} & {
    readonly [
        K in keyof F as MayBeAbsent<F[K]> extends true ? K : never
    ]?: SpecValue<F[K]>;
};

// The compiler from the shorthand to a Schema.

const BASES = {
    string: Schema.String,
    number: Schema.Finite,
    integer: Schema.Int,
    boolean: Schema.Boolean,
} as const;

const TYPES =
    'The types are "string", "number", "integer" and "boolean"; add [] for a list ("string[]") and ? for one that may be left out ("number?").';

const OPTIONS = [
    "type",
    "list",
    "optional",
    "default",
    "description",
    "min",
    "max",
];

const isBase = (name: string): name is Base => Object.hasOwn(BASES, name);

/** A fault of the shorthand, with the argument it is at. */
const fault = (name: string, problem: string): TypeError =>
    new TypeError(`haumea.args: the argument \`${name}\` ${problem}`);

/** What `min` and `max` mean for a kind of value. */
type Measure = "value" | "length" | "none";

interface Typed {
    readonly schema: Schema.Top;
    readonly measure: Measure;
}

const bounded = (
    name: string,
    typed: Typed,
    min: number | undefined,
    max: number | undefined
): Schema.Top => {
    if (min === undefined && max === undefined) return typed.schema;

    if (typed.measure === "none")
        throw fault(
            name,
            "has `min` or `max`, which work for a number, a text and a list only."
        );

    const checks =
        typed.measure === "value"
            ? [
                  ...(min === undefined
                      ? []
                      : [Schema.isGreaterThanOrEqualTo(min)]),
                  ...(max === undefined
                      ? []
                      : [Schema.isLessThanOrEqualTo(max)]),
              ]
            : [
                  ...(min === undefined ? [] : [Schema.isMinLength(min)]),
                  ...(max === undefined ? [] : [Schema.isMaxLength(max)]),
              ];

    // SAFETY: `measure` says which checks fit the schema: a number check for a number, a length check for a text
    // or a list. `Schema.Top` does not carry that, so the checks are given as the schema's own.
    return typed.schema.check(...(checks as [never]));
};

/** The Schema of a type, and what `min` and `max` measure on it. */
const typeOf = (name: string, type: ArgType): Typed => {
    if (Schema.isSchema(type)) return { schema: type, measure: "none" };

    if (Array.isArray(type)) {
        if (type.length === 0 || !type.every(Predicate.isString))
            throw fault(
                name,
                'lists the words it may be, so it needs at least one, and each one a text, such as ["staging", "production"].'
            );

        return { schema: Schema.Literals(type), measure: "none" };
    }

    if (!Predicate.isString(type))
        throw fault(name, `has no type that can be used. ${TYPES}`);

    const list = type.endsWith("[]");
    const base = list ? type.slice(0, -2) : type;

    if (!isBase(base))
        throw fault(
            name,
            `has the type ${JSON.stringify(type)}, which does not exist. ${TYPES}`
        );

    if (list) return { schema: Schema.Array(BASES[base]), measure: "length" };

    return {
        schema: BASES[base],
        measure:
            base === "string"
                ? "length"
                : base === "boolean"
                  ? "none"
                  : "value",
    };
};

/** The options of one argument, whatever form it was written in. */
const optionsOf = (name: string, spec: ArgSpec): ArgOptions => {
    if (Predicate.isString(spec)) {
        const optional = spec.endsWith("?");

        // SAFETY: `typeOf` checks the name; a wrong one fails there with the argument's name.
        const type = (optional ? spec.slice(0, -1) : spec) as ArgTypeName;

        return optional ? { type, optional } : { type };
    }

    if (Schema.isSchema(spec) || Array.isArray(spec)) return { type: spec };

    if (!Predicate.isObject(spec) || !Predicate.hasProperty(spec, "type"))
        throw fault(
            name,
            `must be a type name, a list of words, a Schema, or options with \`type\`. ${TYPES}`
        );

    const unknown = Object.keys(spec).find((key) => !OPTIONS.includes(key));

    if (unknown !== undefined)
        throw fault(
            name,
            `has the option \`${unknown}\`, which does not exist. The options are: ${OPTIONS.join(", ")}.`
        );

    return spec;
};

const numberOption = (
    name: string,
    option: "min" | "max",
    value: number | undefined
): number | undefined => {
    if (value === undefined) return undefined;

    if (typeof value !== "number" || !Number.isFinite(value))
        throw fault(name, `needs a number for \`${option}\`.`);

    return value;
};

/** The Schema of one argument, as a key of the Struct: with its bounds, description, and whether it may be absent. */
const field = (name: string, spec: ArgSpec): Schema.Top => {
    const options = optionsOf(name, spec);
    const typed = typeOf(name, options.type);

    const listed: Typed =
        options.list === true
            ? { schema: Schema.Array(typed.schema), measure: "length" }
            : typed;

    const sized = bounded(
        name,
        listed,
        numberOption(name, "min", options.min),
        numberOption(name, "max", options.max)
    );

    if (
        options.description !== undefined &&
        !Predicate.isString(options.description)
    )
        throw fault(name, "needs a text for `description`.");

    const described =
        options.description === undefined
            ? sized
            : sized.annotate({ description: options.description });

    if (options.default !== undefined)
        return described.pipe(
            Schema.withDecodingDefaultKey(Effect.succeed(options.default))
        );

    return options.optional === true
        ? Schema.optionalKey(described)
        : described;
};

/**
 * The arguments of a tool in the short form: `haumea.args({ service: "string", count: "number?" })`. The answer
 * is a Schema, so it goes where a Schema goes: a tool's `parameters`, a plugin's `settings`, or one argument of
 * another `haumea.args` (an object inside). A mistake throws with the argument's name and the valid choices.
 */
export const args = <const F extends ArgFields>(
    fields: F
): Schema.Codec<
    { readonly [K in keyof ArgsOf<F>]: ArgsOf<F>[K] },
    Schema.Json
> => {
    if (!Predicate.isObject(fields) || Schema.isSchema(fields))
        throw new TypeError(
            'haumea.args needs the arguments by name, such as haumea.args({ service: "string" }).'
        );

    const struct: Schema.Top = Schema.Struct(
        Object.fromEntries(
            Object.entries(fields).map(([name, spec]) => [
                name,
                field(name, spec),
            ])
        )
    );

    // SAFETY: `ArgsOf<F>` is the type-level reading of the same shorthand that `field` compiles, and every value a
    // tool's arguments or a plugin's settings decode from is JSON.
    return struct as Schema.Codec<
        { readonly [K in keyof ArgsOf<F>]: ArgsOf<F>[K] },
        Schema.Json
    >;
};
