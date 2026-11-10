// The conditions of a watch, checked by the host on a poll's result text. A JSON result is read by a path of dot
// keys and numeric indexes; a text result only by `contains` and `changed`. No expressions: a condition is data.
import { Hash, Option, Schema } from "effect";
import type { Condition } from "./models/watch.ts";

const parseJson = Schema.decodeUnknownOption(
    Schema.fromJsonString(Schema.Json)
);

const isObject = Schema.is(Schema.Record(Schema.String, Schema.Json));

const isList = Schema.is(Schema.Array(Schema.Json));

/** One step of a path: a key of an object, or an index of a list. */
const step = (value: Schema.Json, key: string): Option.Option<Schema.Json> => {
    if (isList(value)) return Option.fromUndefinedOr(value[Number(key)]);

    if (isObject(value) && Object.hasOwn(value, key))
        return Option.fromUndefinedOr(value[key]);

    return Option.none();
};

/** The value at a path such as `jobs.0.conclusion`, if there is one. */
const at = (value: Schema.Json, path: string): Option.Option<Schema.Json> =>
    path
        .split(".")
        .filter((key) => key !== "")
        .reduce<Option.Option<Schema.Json>>(
            (found, key) =>
                Option.flatMap(found, (current) => step(current, key)),
            Option.some(value)
        );

/** The hash of a result text, for `changed`. */
export const resultHash = (text: string): string => String(Hash.string(text));

const same = (left: Schema.Json, right: Schema.Json): boolean =>
    JSON.stringify(left) === JSON.stringify(right);

/** Whether `condition` holds on the result `text`. `first` is the hash of the watch's first result. */
export const holds = (
    condition: Condition,
    text: string,
    first: string | undefined
): boolean => {
    if ("all" in condition)
        return condition.all.every((part) => holds(part, text, first));

    if ("any" in condition)
        return condition.any.some((part) => holds(part, text, first));

    if ("contains" in condition) return text.includes(condition.contains);

    if ("changed" in condition)
        return (
            condition.changed &&
            first !== undefined &&
            resultHash(text) !== first
        );

    const value = Option.flatMap(parseJson(text), (json) =>
        at(json, condition.path)
    );

    if ("exists" in condition) return Option.isSome(value) === condition.exists;

    if (Option.isNone(value)) return false;

    if ("equals" in condition) return same(value.value, condition.equals);

    return condition.in.some((entry) => same(value.value, entry));
};
