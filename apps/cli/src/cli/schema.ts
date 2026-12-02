// Owns config schema output, including the settings of the plugins installed with this setup.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { configJsonSchema } from "@haumea/core/app/config/json-schema.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import { KINDS } from "@haumea/core/sources/catalog.ts";
import type { SourceKind } from "@haumea/core/sources/kind.ts";
import { BUNDLED } from "../bundled.ts";
import { paths, type Context } from "./context.ts";
import { RESERVED } from "./host-commands.ts";
import { pluginsOf } from "./plugin/load.ts";
import { usageProblem } from "./usage.ts";

/** The name of the schema file next to a config. */
export const SCHEMA_FILE = "haumea.schema.json";

/** The reference a config holds to the schema file next to it. */
export const SCHEMA_REFERENCE = `./${SCHEMA_FILE}`;

const kindsOf = async (
    context: Context
): Promise<ReadonlyArray<SourceKind>> => {
    try {
        const plugins = await pluginsOf(context, RESERVED);

        return [...KINDS, ...plugins.flatMap((plugin) => plugin.sources)];
    } catch (error) {
        // Diagnostics stay off stdout so redirected schema output is still JSON.
        console.error(
            `Schema: setup plugins could not load; writing without them. ${String(error)}`
        );

        try {
            const plugins = await Effect.runPromise(
                loadPlugins({ files: [], bundled: BUNDLED, reserved: RESERVED })
            );

            return [...KINDS, ...plugins.flatMap((plugin) => plugin.sources)];
        } catch (failure) {
            console.error(
                `Schema: bundled plugins could not load; writing without them. ${String(failure)}`
            );

            return KINDS;
        }
    }
};

const text = async (context: Context): Promise<string> =>
    `${JSON.stringify(configJsonSchema(await kindsOf(context)), null, 4)}\n`;

/** Write the schema beside a config, even when its plugins cannot load. */
export const writeSchema = async (
    directory: string,
    context: Context
): Promise<string> => {
    const file = join(directory, SCHEMA_FILE);
    writeFileSync(file, await text(context));

    return file;
};

/** Print the schema, or with `--write` put it next to the config. */
export const schema = async (
    context: Context,
    rest: ReadonlyArray<string>
): Promise<void> => {
    if (rest.length === 0) context.say((await text(context)).trimEnd());
    else if (rest.length === 1 && rest[0] === "--write")
        context.say(
            `Wrote ${await writeSchema(paths(context).directory, context)}.`
        );
    else throw usageProblem(["schema", ...rest]);
};
