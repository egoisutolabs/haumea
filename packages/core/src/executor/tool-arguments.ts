// The arguments of a tool call as the text values that the Policy's tool rules match.
import { Schema } from "effect";
import { ToolArgs } from "../agent/tool.ts";

/** How deep a nested argument is read for its dotted names. Deeper values are matched as their JSON text. */
const ARGUMENT_DEPTH = 4;

const argumentText = (value: ToolArgs[string]): string =>
    Schema.is(Schema.String)(value) ? value : JSON.stringify(value);

/** The entries of one argument: its own text, and each field of an object under a dotted name such as `job.name`. */
const argumentEntries = (
    name: string,
    value: ToolArgs[string],
    depth: number
): ReadonlyArray<readonly [string, string]> => {
    const own = [name, argumentText(value)] as const;

    if (depth >= ARGUMENT_DEPTH || !Schema.is(ToolArgs)(value)) return [own];

    return [
        own,
        ...Object.entries(value).flatMap(([field, inner]) =>
            argumentEntries(`${name}.${field}`, inner, depth + 1)
        ),
    ];
};

/**
 * Turn tool arguments into the text values that tool-rule globs match. A value that is not text is its JSON; a
 * field inside an object also has a dotted name, so a rule can name `options.env`.
 */
export const argumentFacts = (args: ToolArgs): ReadonlyMap<string, string> =>
    new Map(
        Object.entries(args).flatMap(([name, value]) =>
            argumentEntries(name, value, 0)
        )
    );
