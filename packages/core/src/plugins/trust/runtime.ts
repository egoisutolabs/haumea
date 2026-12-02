// Carry discovery's config and origins to the loader so it checks bytes before any import.
import type { PluginEntry } from "../files.ts";
import { pluginTrustStatus, trustMessage, trustMode } from "../trust.ts";
import { cleanSnapshots } from "./cache.ts";
import { snapshotPlugin } from "./snapshot.ts";

/** Keep the trust mode available to diagnostic callers. */
export { trustMode } from "../trust.ts";

const discovered = new WeakMap<
    ReadonlyArray<string>,
    | {
          config: string;
          entries: ReadonlyArray<PluginEntry>;
          approved: ReadonlySet<string>;
      }
    | "unconfigured"
>();

/** Preserve discovery context without changing the loader's file-list interface. */
export const trustFiles = (
    config: string,
    entries: ReadonlyArray<PluginEntry>,
    approved: ReadonlySet<string> = new Set()
): ReadonlyArray<string> => {
    const files = entries.flatMap((entry) =>
        entry.file === undefined ? [] : [entry.file]
    );

    discovered.set(files, {
        config,
        approved,
        entries: entries.filter((entry) => entry.file !== undefined),
    });

    return files;
};

/** Explicitly mark test inputs that do not belong to an operator setup. */
export const unconfiguredFiles = (
    files: ReadonlyArray<string>
): ReadonlyArray<string> => {
    discovered.set(files, "unconfigured");

    return files;
};

/**
 * The setup that a discovered list belongs to, with the origin of each of its files, for a caller that discovers
 * the list again with more files. Nothing for files of no setup.
 */
export const discoveryOf = (
    files: ReadonlyArray<string>
):
    | { readonly config: string; readonly origins: ReadonlyArray<string> }
    | undefined => {
    const context = contextOf(files);

    return context === undefined || context === "unconfigured"
        ? undefined
        : {
              config: context.config,
              origins: context.entries.map((entry) => entry.origin),
          };
};

const contextOf = (files: ReadonlyArray<string>) => {
    const context = discovered.get(files);

    if (context === undefined && files.length > 0)
        throw new Error(
            "Plugin trust context is missing. Use trustFiles for setup plugins or unconfiguredFiles for a test without a setup; do not copy discovered file arrays."
        );

    return context;
};

/** Fix this load's trust mode, then capture each plugin immediately before its import. */
export const preparePluginImports = (files: ReadonlyArray<string>) => {
    const context = contextOf(files);

    const required =
        context !== undefined &&
        context !== "unconfigured" &&
        trustMode(context.config) === "required";

    if (context !== undefined && context !== "unconfigured")
        cleanSnapshots(context.config);
    const releases: Array<() => void> = [];

    return {
        release: () => {
            for (const release of releases.splice(0)) release();
        },
        config: context === "unconfigured" ? undefined : context?.config,
        warnings: required ? [] : checkPluginTrust(files),
        file: (file: string): string => {
            if (!required) return file;

            const entry = context.entries.find(
                (candidate) => candidate.file === file
            );

            if (entry === undefined)
                throw new Error(`No trust origin for ${file}.`);

            const snapshot = snapshotPlugin(
                context.config,
                entry,
                context.approved.has(entry.origin)
            );

            releases.push(snapshot.release);

            return snapshot.file;
        },
    };
};

/** Check discovered files for diagnostics. Raw lists must declare their trust context. */
export const checkPluginTrust = (
    files: ReadonlyArray<string>
): ReadonlyArray<string> => {
    const context = contextOf(files);

    if (context === undefined || context === "unconfigured") return [];
    const mode = trustMode(context.config);

    if (mode === "off") return [];
    let messages: ReadonlyArray<string>;

    try {
        messages = pluginTrustStatus(
            context.config,
            context.entries.filter(
                (entry) => !context.approved.has(entry.origin)
            )
        ).flatMap((found) =>
            found.status === "trusted" ? [] : [trustMessage(found)]
        );
    } catch (error) {
        messages = [
            `${String(error)}. Review the lock and run \`haumea plugin trust\` with the same config.`,
        ];
    }

    if (mode === "required" && messages.length > 0)
        throw new Error(messages.join("\n"));

    return messages;
};

/**
 * The origin a discovered file was named by: its path, or the name of its package. A file of no setup is its own
 * origin.
 */
export const originOfFile = (
    files: ReadonlyArray<string>,
    file: string
): string => {
    const context = discovered.get(files);

    if (context === undefined || context === "unconfigured") return file;

    return context.entries.find((entry) => entry.file === file)?.origin ?? file;
};
