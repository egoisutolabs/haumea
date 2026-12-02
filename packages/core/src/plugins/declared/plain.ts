// Owns the copy of what a plugin gives or answers into values that the host owns. An object of a plugin can run
// the plugin's code whenever it is read: a getter, a Proxy, a `toString`. So the host reads such an object one
// time, in the plugin's own fiber, and keeps a copy made of plain values: texts, numbers, lists, and objects
// without a prototype of the plugin. After the copy the host never reads the plugin's object again.
import { Cause, Predicate } from "effect";

/** The deepest nesting that is copied. A value that holds itself is deeper than any limit. */
const MAX_DEPTH = 64;

/** What stands in a copy for a value that is no plain data, such as an object of a class or a Proxy of one. */
export class Opaque {
    readonly kind: string;

    constructor(kind: string) {
        this.kind = kind;
        Object.freeze(this);
    }

    toString(): string {
        return `[${this.kind}]`;
    }
}

/** The errors that the host made itself, inside a plugin's run: they cross as they are. */
const hostMade = new WeakSet<object>();

/** Mark an error that the host's own code made, so that it crosses out of a plugin's run as it is. */
export const hostError = <Made extends object>(error: Made): Made => {
    hostMade.add(error);

    return error;
};

/** Whether the host's own code made this error. */
export const isHostError = <Value>(value: Value): boolean =>
    Predicate.isObject(value) && hostMade.has(value);

const isPlainObject = <Value extends object>(value: Value): boolean => {
    const prototype: object | null = Object.getPrototypeOf(value);

    return prototype === Object.prototype || prototype === null;
};

/** The own enumerable fields of a plugin's object, each read one time, as pairs of a key and a value. */
const fieldsOf = <Value extends object>(value: Value) =>
    Object.keys(value).map((key) => {
        // SAFETY: an own enumerable key of the object.
        const field = value[key as keyof Value];

        return [key, field] as const;
    });

/**
 * A copy of an answer that the host owns. Texts, numbers and the like stay; a list and a plain object are read
 * one time into a new one; a function stays as it is, because the host calls no function that it finds in an
 * answer; every other object becomes an `Opaque` mark. Call it in the plugin's own fiber.
 *
 * The copy has the form of what it copies; a part of it that is no plain data is an `Opaque` mark, which the check
 * of each answer refuses by its own sentence. That is the invariant of each assertion below.
 */
export const plain = <Value>(value: Value, depth = 0): Value => {
    // A list is an object too: `Predicate.isObject` of Effect 4 answers `false` for it.
    if (!Predicate.isObjectOrArray(value)) return value;

    if (isHostError(value) || value instanceof Opaque) return value;

    if (depth >= MAX_DEPTH) {
        // SAFETY: the mark stands for the value (see above).
        return new Opaque("too deep") as Value;
    }

    if (Array.isArray(value)) {
        // SAFETY: a list copied item by item (see above).
        return Array.from(value, (item) => plain(item, depth + 1)) as Value;
    }

    if (value instanceof Error) {
        // SAFETY: the host's copy of the error (see above).
        return ownedError(value, depth) as Value;
    }

    if (!isPlainObject(value)) {
        // SAFETY: the mark stands for the value (see above).
        return new Opaque(kindOf(value)) as Value;
    }

    // `fromEntries` defines each field: a key `__proto__` is a field, and no prototype.
    const copy = Object.fromEntries(
        fieldsOf(value).map(([key, field]) => [key, plain(field, depth + 1)])
    );

    // SAFETY: an object copied field by field (see above).
    return copy as Value;
};

/** The name of the class of an object, for the mark that stands for it. */
const kindOf = <Value extends object>(value: Value): string => {
    try {
        const made: unknown = Object.getPrototypeOf(value)?.constructor;

        return Predicate.isFunction(made) && Predicate.isString(made.name)
            ? made.name || "object"
            : "object";
    } catch {
        return "object";
    }
};

/** A text of a plugin's value, read one time. A value that cannot be read as a text is named by its kind. */
const textOf = <Value>(value: Value): string | undefined => {
    if (Predicate.isString(value)) return value;

    if (Predicate.isNumber(value) || Predicate.isBoolean(value))
        return String(value);

    return undefined;
};

/**
 * An error of a plugin as the host keeps it: an `Error` of the host with the plugin's name, message and tag, read
 * one time. `String(error)` and `error.message` of the copy run no code of the plugin.
 */
export class PluginThrown extends Error {
    readonly _tag?: string;
    readonly unknownOutcome?: boolean;
    /** Whether the plugin's value was an `Error`. A failure that was none keeps its own value in `value`. */
    readonly value?: unknown;
}

const ownedError = (error: Error, depth: number): PluginThrown => {
    // The failure of `Effect.tryPromise(() => promise)` without a `catch` only says where it came from: the
    // promise's own error is its cause, and that is the one to keep.
    const real =
        error instanceof Cause.UnknownError && error.cause instanceof Error
            ? error.cause
            : error;

    // SAFETY: the fields are read as unknown values and checked one by one.
    const given: {
        readonly name?: unknown;
        readonly message?: unknown;
        readonly _tag?: unknown;
        readonly unknownOutcome?: unknown;
        readonly cause?: unknown;
    } = real as never;

    const message = textOf(given.message) ?? "";
    const cause = given.cause;

    const copy = new PluginThrown(
        message,
        cause === undefined || depth >= MAX_DEPTH
            ? undefined
            : { cause: owned(cause, depth + 1) }
    );

    const name = textOf(given.name);
    const tag = textOf(given._tag);

    Object.defineProperty(copy, "name", {
        value: name === undefined || name === "" ? "Error" : name,
        enumerable: false,
        writable: true,
        configurable: true,
    });

    // A copy has no stack of the host: the place it was made says nothing about the plugin's fault.
    Object.defineProperty(copy, "stack", {
        value: `${copy.name}: ${message}`,
        enumerable: false,
        writable: true,
        configurable: true,
    });

    if (tag !== undefined)
        Object.defineProperty(copy, "_tag", { value: tag, enumerable: true });

    if (given.unknownOutcome === true)
        Object.defineProperty(copy, "unknownOutcome", {
            value: true,
            enumerable: true,
        });

    return hostError(copy);
};

/**
 * What a plugin failed or died with, as the host keeps it: an error of the host's own code as it is, an `Error`
 * as a `PluginThrown`, and any other value as its plain copy. Call it in the plugin's own fiber.
 */
export const owned = <Failure>(failure: Failure, depth = 0): Failure => {
    if (isHostError(failure)) return failure;

    if (failure instanceof Error) {
        // SAFETY: the host's copy of the error stands for it: its name, message and tag, read one time.
        return ownedError(failure, depth) as Failure;
    }

    return plain(failure, depth);
};

/**
 * The fields that a plugin wrote into a definition, read one time each into a new object of the host: a getter
 * answers once, and a later change of the plugin's object changes nothing. The values stay as they are; the
 * caller copies the data among them with `plain` and binds the functions.
 */
export const written = <Definition extends object>(
    definition: Definition
): Definition => {
    if (!Predicate.isObject(definition) || Array.isArray(definition))
        return definition;

    // Without a prototype: a field that a plugin put on `Object.prototype` is no field of the definition.
    const copy = Object.setPrototypeOf(
        Object.fromEntries(fieldsOf(definition)),
        null
    );

    // SAFETY: the copy has the own fields of the definition, each read one time.
    return copy as Definition;
};

/** Freeze a value of the host all the way down: its lists and its plain objects. Functions stay callable. */
export const frozen = <Value>(value: Value, depth = 0): Value => {
    if (
        !Predicate.isObjectOrArray(value) ||
        Object.isFrozen(value) ||
        depth >= MAX_DEPTH ||
        !(Array.isArray(value) || isPlainObject(value))
    )
        return value;

    Object.freeze(value);

    for (const [, field] of fieldsOf(value)) frozen(field, depth + 1);

    return value;
};
