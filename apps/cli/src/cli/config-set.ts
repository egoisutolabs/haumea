// `haumea config set`: change values of the config file without an editor, such as the ports, the model of a
// role, or a setting of a Source. The whole config is checked before it is written, and the settings of each
// Source after; a value that does not fit leaves the file as it was. `haumea source set` is the same for one
// Source's settings. The Policy and a plugin's settings have their own commands, which check more.
import { HaumeaConfigSchema } from "@haumea/core/app/config.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { Schema } from "effect";
import { paths, Problem, setupOf, type Context } from "./context.ts";
import { fieldsAt, fitting, writeSetup } from "./setup-file.ts";
import { assignmentOf, withValue } from "./setup-values.ts";
import { checkSourceSettings } from "./source/kinds.ts";
import { usageProblem } from "./usage.ts";

/** The parts of the config that another command writes, with more checks than this one has. */
const OWNED = new Map([
    [
        "policy",
        "The Policy has its own commands, and after the first start it is in the state, not in the file: haumea help policy",
    ],
    [
        "pluginSettings",
        "The settings of a plugin are checked by the plugin: haumea plugin set <name> key=value",
    ],
]);

/**
 * Write the assignments into the config. Each is `dotted.key=value`; `under` is put before every key. Nothing is
 * written when the config would not fit its Schema or a Source's settings would not fit its kind.
 */
export const setValues = async (
    context: Context,
    items: ReadonlyArray<string>,
    command: ReadonlyArray<string>,
    under: ReadonlyArray<string> = []
): Promise<ReadonlyArray<string>> => {
    const { config: file } = paths(context);
    const before = readFileSync(file, "utf8");
    let setup = setupOf(context);
    const keys: Array<string> = [];

    for (const item of items) {
        const { key, value } = assignmentOf(item, command);
        const path = [...under, ...key.split(".")];
        const owner = OWNED.get(path[0] ?? "");

        if (owner !== undefined)
            throw new Problem(`Nothing was written. ${owner}`);

        setup = withValue(setup, path, value, path[0] ?? "");
        keys.push(path.join("."));
    }

    fitting(file, setup, () =>
        Schema.decodeUnknownSync(HaumeaConfigSchema, {
            onExcessProperty: "error",
            errors: "all",
        })(setup)
    );

    writeSetup(file, setup);

    // The settings of a Source are checked by its kind, which reads the file: a misfit puts the old file back.
    try {
        await checkSourceSettings(context);
    } catch (error) {
        writeFileSync(file, before);

        throw error instanceof Problem
            ? new Problem(`${error.message}\nNothing was written.`, {
                  cause: error,
              })
            : error;
    }

    return keys;
};

const written = (context: Context, keys: ReadonlyArray<string>): string =>
    `Wrote ${keys.join(", ")} to ${paths(context).config}. A haumea that runs reads the config at its next start.`;

/** `haumea config set key=value [key=value]...` */
export const config = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const [verb, ...items] = words;

    if (verb !== "set") throw usageProblem(["config", ...words]);

    if (items.length === 0)
        throw usageProblem(
            ["config", "set"],
            "Say what to set, such as http.port=3978."
        );

    context.say(
        written(context, await setValues(context, items, ["config", "set"]))
    );
};

/** `haumea source set <id> key=value [key=value]...`: the settings of one Source. */
export const setSourceSettings = async (
    context: Context,
    id: string | undefined,
    items: ReadonlyArray<string>
): Promise<void> => {
    const sources = fieldsAt(setupOf(context), "sources");

    if (id === undefined || items.length === 0)
        throw usageProblem(
            ["source", "set"],
            "Say which Source and what to set, such as apiUrl=https://beacon.example."
        );

    if (!Object.hasOwn(sources, id))
        throw new Problem(
            `No Source ${id}. ${Object.keys(sources).length === 0 ? "The config has no Source." : `The Sources: ${Object.keys(sources).join(", ")}.`}`
        );

    const keys = await setValues(
        context,
        items,
        ["source", "set"],
        ["sources", id, "settings"]
    );

    context.say(written(context, keys));
};
