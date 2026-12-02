// Stored scripts (phase 2 of the scripts plan): named programs a person reviewed, which an agent runs by name with
// `haumea_run_script`. A script never runs at any version but the stored one; its hash goes in the Journal. dsh keeps
// the team's knowledge as versioned skills (markdown); a stored script is the executable form of that, under the Policy.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseCodemodeSource } from "@earendil-works/pi-codemode";
import { Context, Data, Effect, Layer, Option, Schema } from "effect";

/** The first line of a stored script: `// @script: {"description": "...", "args": {...json schema...}}`. */
export const SCRIPT_HEADER = "// @script:";

const Header = Schema.fromJsonString(
    Schema.Struct({
        description: Schema.String,
        /** The JSON Schema of the script's `args`, as the model sees it. */
        args: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    })
);

const SCRIPT_NAME = /^[a-z][a-z0-9-]*$/;

/** One stored script: a named script a person reviewed. */
export interface StoredScript {
    readonly name: string;
    readonly description: string;
    readonly args: Readonly<Record<string, Schema.Json>>;
    /** The JavaScript after the header, as the sandbox runs it (its own `// @options` line kept). */
    readonly source: string;
    /** The SHA-256 of the file, so a run's record says which version ran. */
    readonly hash: string;
}

/** The stored scripts could not be read. The message names the file and the fault. */
export class ScriptsError extends Data.TaggedError("ScriptsError")<{
    readonly message: string;
}> {}

/** Read one stored script from its file text. */
export const parseStoredScript = (
    name: string,
    text: string
): Effect.Effect<StoredScript, ScriptsError> =>
    Effect.gen(function* () {
        if (!SCRIPT_NAME.test(name))
            return yield* new ScriptsError({
                message: `Script "${name}": a name must match ${SCRIPT_NAME.source}`,
            });

        const [first = "", ...rest] = text.split("\n");

        if (!first.startsWith(SCRIPT_HEADER))
            return yield* new ScriptsError({
                message: `Script "${name}": the first line must be ${SCRIPT_HEADER} {"description": "..."}`,
            });

        const header = Schema.decodeUnknownOption(Header)(
            first.slice(SCRIPT_HEADER.length).trim()
        );

        if (Option.isNone(header))
            return yield* new ScriptsError({
                message: `Script "${name}": the header is not {"description": string, "args"?: a JSON Schema}`,
            });

        const source = rest.join("\n");

        // The body must be a script the sandbox takes (its options line included).
        const parsed = Effect.try({
            try: () => parseCodemodeSource(source),
            catch: (error) =>
                new ScriptsError({
                    message: `Script "${name}": ${String(error)}`,
                }),
        });

        yield* parsed;

        return {
            name,
            description: header.value.description,
            args: header.value.args ?? {},
            source,
            hash: createHash("sha256").update(text).digest("hex").slice(0, 16),
        };
    });

/** The stored scripts of this installation. */
export class StoredScripts extends Context.Service<
    StoredScripts,
    { readonly all: ReadonlyArray<StoredScript> }
>()("haumea/StoredScripts") {
    static readonly none = Layer.succeed(StoredScripts, { all: [] });

    /** Every `*.js` of a directory, read once at start. A file that is not a script stops the start. */
    static readonly fromDirectory = (path: string) =>
        Layer.effect(
            StoredScripts,
            Effect.gen(function* () {
                const files = yield* Effect.try({
                    try: () =>
                        readdirSync(path)
                            .filter((file) => file.endsWith(".js"))
                            .sort(),
                    catch: (error) =>
                        new ScriptsError({
                            message: `Cannot read the scripts directory ${path}: ${String(error)}`,
                        }),
                });

                const all = yield* Effect.forEach(files, (file) =>
                    parseStoredScript(
                        basename(file, ".js"),
                        readFileSync(join(path, file), "utf8")
                    )
                );

                return { all };
            })
        );
}

/** The scripts as the system prompt lists them. */
export const scriptCatalog = (scripts: ReadonlyArray<StoredScript>): string =>
    scripts
        .map(
            (script) =>
                `- ${script.name}: ${script.description}${Object.keys(script.args).length === 0 ? "" : ` args: ${JSON.stringify(script.args)}`}`
        )
        .join("\n");
