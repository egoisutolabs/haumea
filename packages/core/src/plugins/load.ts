// Load the plugins of the config and give their Source kinds to the registry. A plugin is the operator's own code:
// it runs inside haumea with all that haumea can reach, so only files of the operator's setup are loaded.
import { pathToFileURL } from "node:url";
import { Data, Effect, Layer } from "effect";
import { HaumeaConfig } from "../app/config.ts";
import { KINDS } from "../sources/catalog.ts";
import type { SourceKind } from "../sources/kind.ts";
import { PluginKinds } from "../sources/registry/instances.ts";
import { API, type Plugin } from "./api.ts";

/** A plugin did not load. The message names the file and the cause; the start stops. */
export class PluginError extends Data.TaggedError("PluginError")<{
    readonly message: string;
}> {}

/** A plugin that comes with the command, such as `@haumea/github`, under the name a message gives it. */
export interface Bundled {
    readonly name: string;
    readonly plugin: Plugin;
}

const fromFile = async (file: string): Promise<Plugin> => {
    // SAFETY: the module is the operator's file; the check below is on the one export that is used.
    const module = (await import(pathToFileURL(file).href)) as {
        readonly default?: Plugin;
    };

    if (!(module.default instanceof Function))
        throw new Error("its default export is not a function");

    return module.default;
};

/**
 * The Source kinds of the plugins, in order: the ones that come with the command, then the files of the setup.
 * A kind that is there already is an error.
 */
export const loadPlugins = (
    files: ReadonlyArray<string>,
    bundled: ReadonlyArray<Bundled> = []
) =>
    Effect.gen(function* () {
        const taken = new Set(KINDS.map((kind) => kind.kind));
        const kinds: Array<SourceKind> = [];

        const all = [
            ...bundled.map((entry) => ({
                name: entry.name,
                plugin: () => Promise.resolve(entry.plugin),
            })),
            ...files.map((file) => ({
                name: file,
                plugin: () => fromFile(file),
            })),
        ];

        for (const { name, plugin } of all) {
            const added = yield* Effect.tryPromise({
                try: async () => [await (await plugin())(API)].flat(),
                catch: (error) =>
                    new PluginError({
                        message: `The plugin ${name} did not load: ${String(error)}`,
                    }),
            });

            for (const kind of added) {
                if (taken.has(kind.kind))
                    return yield* new PluginError({
                        message: `The plugin ${name} adds the Source kind "${kind.kind}", which is there already.`,
                    });

                taken.add(kind.kind);
                kinds.push(kind);
            }
        }

        return kinds;
    });

/** The Source kinds of the bundled plugins and of the config's plugins, for the registry. */
export const configuredPlugins = (bundled: ReadonlyArray<Bundled>) =>
    Layer.effect(
        PluginKinds,
        Effect.flatMap(HaumeaConfig, (config) =>
            loadPlugins(config.plugins ?? [], bundled)
        )
    );
