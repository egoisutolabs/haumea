// The checks of what one part of the config says of another: a setting that names a Source must name one the
// config has. A Channel (`{ "source": ..., "address": ... }`) is how a setting says where a message goes, in the
// settings of a Source (`notify`) and in a destination; a Channel of a Source that is not there would lose every
// reply, and nothing else finds it before the first reply.
import { Schema } from "effect";
import { SCHEDULE_SOURCE } from "../../core/schedules.ts";
import { meant } from "./explain.ts";

const isFields = Schema.is(Schema.Record(Schema.String, Schema.Json));

const isText = Schema.is(Schema.String);

/** Each Channel under a value, with its place: an object that has a `source` and an `address`, both texts. */
const channelsIn = (
    value: Schema.Json | undefined,
    place: string
): ReadonlyArray<readonly [place: string, source: string]> => {
    if (Array.isArray(value))
        return value.flatMap((entry: Schema.Json, index) =>
            channelsIn(entry, `${place}[${index}]`)
        );

    if (!isFields(value)) return [];

    const { source, address } = value;

    return [
        ...(isText(source) && isText(address)
            ? [[`${place}.source`, source] as const]
            : []),
        ...Object.entries(value).flatMap(([key, inner]) =>
            channelsIn(inner, `${place}.${key}`)
        ),
    ];
};

/**
 * One line for each setting that names a Source the config does not have. `written` is the config as the file has
 * it; `builtIn` are the Sources a harness runs itself.
 */
export const referenceMistakes = (
    written: Readonly<Record<string, Schema.Json>>,
    builtIn: ReadonlyArray<string> = []
): ReadonlyArray<string> => {
    const sources = isFields(written["sources"]) ? written["sources"] : {};
    const ids = Object.keys(sources);
    const known = new Set([...ids, ...builtIn, SCHEDULE_SOURCE]);

    return [
        ...Object.entries(sources).flatMap(([id, entry]) =>
            channelsIn(
                isFields(entry) ? entry["settings"] : undefined,
                `sources.${id}.settings`
            )
        ),
        ...channelsIn(written["destinations"], "destinations"),
    ].flatMap(([place, source]) => {
        if (known.has(source)) return [];

        const close = meant(source, ids);

        return [
            `\`${place}\` names the Source ${JSON.stringify(source)}, and the config has no Source with that id.${close === undefined ? "" : ` Did you mean ${JSON.stringify(close)}?`} Its Sources are: ${ids.join(", ") || "none"}.`,
        ];
    });
};
