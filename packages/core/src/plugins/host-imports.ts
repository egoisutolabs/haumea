// Owns the one rule for what a plugin file of a home imports from the host. A home has no `node_modules`, so a
// file there that imports `@haumea/core/plugin`, `@haumea/core/testing` or `effect` could not load. This module
// registers one resolve hook for the process: for an importer under a registered directory, those names resolve
// to the copies that the host itself runs. So a plugin and the host share one `Inbox` and one Effect.
import { realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { sep } from "node:path";
import { pathToFileURL } from "node:url";

/** The address of this module. A child process, such as `haumea plugin test`, imports it to get the same host. */
export const HOST_IMPORTS_URL = import.meta.url;

// A release runs built JavaScript and a checkout runs the TypeScript: the entries are the ones next to this file.
const EXTENSION = HOST_IMPORTS_URL.endsWith(".ts") ? "ts" : "js";

const ENTRIES: ReadonlyMap<string, string> = new Map(
    ["plugin", "testing"].map((name) => [
        `@haumea/core/${name}`,
        new URL(`../${name}.${EXTENSION}`, HOST_IMPORTS_URL).href,
    ])
);

/** The names that a plugin shares with the host: the two public entries and Effect. */
export const isHostImport = (specifier: string): boolean =>
    ENTRIES.has(specifier) ||
    specifier === "effect" ||
    specifier.startsWith("effect/");

/** The registered directories, as the start of the address of every file under them. */
const roots = new Set<string>();

let registered = false;

/** A package installed under a home keeps its own dependencies: only a missing one comes from the host. */
const inPackage = (parent: string, root: string): boolean =>
    `/${parent.slice(root.length)}`.includes("/node_modules/");

const register = (): void => {
    registered = true;

    registerHooks({
        resolve(specifier, context, next) {
            const parent = context.parentURL;

            if (parent === undefined || !isHostImport(specifier))
                return next(specifier, context);

            const root = [...roots].find((prefix) => parent.startsWith(prefix));

            if (root === undefined) return next(specifier, context);

            // Effect resolves as this module itself would import it: the host's installed copy.
            const host = () =>
                next(ENTRIES.get(specifier) ?? specifier, {
                    ...context,
                    parentURL: HOST_IMPORTS_URL,
                });

            if (!inPackage(parent, root)) return host();

            try {
                return next(specifier, context);
            } catch (error) {
                // A name that is not installed in the package comes from the host.
                if (
                    error instanceof Error &&
                    "code" in error &&
                    error.code === "ERR_MODULE_NOT_FOUND"
                )
                    return host();

                throw error;
            }
        },
    });
};

/**
 * Make the host's public entries and Effect available to the files under `directory`: a home, or the folder of a
 * plugin file. A file there gets the host's own copies, whatever is installed next to it. A package under a
 * `node_modules` of the directory resolves as Node resolves it, and gets the host's copy only for a name that is
 * not installed. The hook is registered once and stays for the life of the process.
 */
export const hostImports = (directory: string): void => {
    for (const path of [directory, realDirectory(directory)])
        roots.add(pathToFileURL(path + sep).href);

    if (!registered) register();
};

const realDirectory = (directory: string): string => {
    try {
        return realpathSync(directory);
    } catch {
        // A directory that does not exist has no files to import from.
        return directory;
    }
};
