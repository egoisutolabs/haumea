// Tests of the help an editor shows: every property of the config schema, and every setting of a bundled Source
// kind, says in one sentence what it is for.
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { configJsonSchema } from "@haumea/core/app/config/json-schema.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import { KINDS } from "@haumea/core/sources/catalog.ts";
import { BUNDLED } from "../src/bundled.ts";
import { RESERVED } from "../src/cli/host-commands.ts";

const plugins = await Effect.runPromise(
    loadPlugins({ files: [], bundled: BUNDLED, reserved: RESERVED })
);

const document = Schema.decodeUnknownSync(Schema.Json)(
    configJsonSchema([...KINDS, ...plugins.flatMap((plugin) => plugin.sources)])
);

const Node = Schema.Record(Schema.String, Schema.Json);
const isNode = Schema.is(Node);

/** The definition a `$ref` of this document names. */
const referenced = (ref: Schema.Json | undefined): Schema.Json | undefined => {
    if (typeof ref !== "string" || !isNode(document)) return undefined;

    const definitions = document["$defs"];

    return isNode(definitions)
        ? definitions[ref.replace("#/$defs/", "")]
        : undefined;
};

/** Whether an editor has a sentence to show for this property: its own, or the one of the definition it names. */
const described = (node: Schema.Json | undefined): boolean => {
    if (!isNode(node)) return false;

    const text = node["description"];

    if (typeof text === "string" && text.trim() !== "") return true;

    return described(referenced(node["$ref"]));
};

/** Each property of the document, by its path, with whether it has a description. */
const properties = (
    node: Schema.Json | undefined,
    path: string
): ReadonlyArray<readonly [string, boolean]> => {
    if (Array.isArray(node))
        return node.flatMap((item, index) =>
            properties(item, `${path}[${index}]`)
        );

    if (!isNode(node)) return [];

    return Object.entries(node).flatMap(([key, value]) =>
        key === "properties" && isNode(value)
            ? Object.entries(value).flatMap(([name, property]) => [
                  [`${path}.${name}`, described(property)] as const,
                  ...properties(property, `${path}.${name}`),
              ])
            : properties(value, key === "$defs" ? path : `${path}/${key}`)
    );
};

describe("the config schema's help", () => {
    const all = properties(document, "");

    it("describes every property, the settings of the bundled Source kinds too", () => {
        const silent = all.flatMap(([path, has]) => (has ? [] : [path]));

        expect(all.length).toBeGreaterThan(150);
        expect(silent).toEqual([]);
    });

    it("describes the settings of each bundled Source kind", () => {
        const paths = all.map(([path]) => path);

        for (const setting of ["thread", "sender", "appId", "webhookSecret"])
            expect(paths.some((path) => path.endsWith(`.${setting}`))).toBe(
                true
            );
    });
});
