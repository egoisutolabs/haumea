// Check plugins independently so one broken origin cannot hide the remaining results.
import { Effect } from "effect";
import { isPluginPath } from "@haumea/core/plugins/files.ts";
import { handedBy } from "@haumea/core/plugins/redact/handed.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import { partsLine } from "@haumea/core/plugins/loaded.ts";
import { BUNDLED } from "../../bundled.ts";
import { paths, Problem, type Context } from "../context.ts";
import { checkOrigins, pluginSettings } from "./load.ts";
import { installedVersion, recordedVersion } from "./install.ts";
import { probePlugin } from "./probe.ts";
import { installedCommit, installedHash, packageSources } from "./sources.ts";
import { recoverPluginUpdates } from "./update.ts";

/** One line of the check of an installed package against the home's record of it. */
interface RecordLine {
    readonly matches: boolean;
    readonly text: string;
}

/**
 * Whether an installed package is what the home recorded: the version of npm's record for a registry package,
 * the hash of the installed files for a package of a folder, the commit for a package of a git repository.
 */
const recordLine = (directory: string, name: string): RecordLine => {
    const installed = installedVersion(directory, name);
    const source = packageSources(directory)[name];
    const again = `Install it again from there: haumea plugin update ${name}`;

    if (source?.kind === "local") {
        const matches = installedHash(directory, name) === source.hash;

        return {
            matches,
            text: `${name}: installed ${installed} from the folder ${source.path}; its files ${matches ? "are as recorded at the install (matches)" : `differ from recorded: something changed the installed copy (differs). ${again}`}`,
        };
    }

    if (source?.kind === "git") {
        const commit = installedCommit(directory, name);
        const matches = commit === source.commit;

        return {
            matches,
            text: `${name}: installed ${installed} from ${source.url}; commit ${commit?.slice(0, 12) ?? "unknown"}, recorded ${source.commit?.slice(0, 12) ?? "none"}${matches ? " (matches)" : ` (differs). ${again}`}`,
        };
    }

    const recorded = recordedVersion(directory, name);
    const matches = installed === recorded;

    return {
        matches,
        text: `${name}: installed ${installed}; recorded ${recorded ?? "none"}${matches ? " (matches)" : " (differs)"}`,
    };
};

/** Print each plugin's load result and package version drift, and fail after all checks finish. */
export const checkPlugins = async (
    context: Context,
    reserved: ReadonlySet<string>,
    /** False for `--no-layers`: the check builds no plugin's Layer, so no real client opens. */
    layers = true
): Promise<void> => {
    recoverPluginUpdates(context);
    const { directory } = paths(context);
    const origins = checkOrigins(context);
    let failed = false;
    // The causes said so far: the check of all plugins together finds the fault of one plugin again.
    const causes = new Set<string>();

    const check = async (name: string, run: () => Promise<string>) => {
        try {
            context.say(`ok ${name}: ${await run()}`);
        } catch (error) {
            const cause =
                error instanceof Error ? error.message : String(error);

            failed = true;

            if (!causes.has(cause)) context.say(`failed ${name}: ${cause}`);
            causes.add(cause);
        }
    };

    const resolved = pluginSettings(context);

    for (const bundled of BUNDLED)
        await check(bundled.name, async () =>
            (
                await Effect.runPromise(
                    loadPlugins({
                        files: [],
                        bundled: [bundled],
                        reserved,
                        settings: resolved.settings,
                        missing: resolved.missing,
                        handed: handedBy(resolved.references, resolved.sources),
                    })
                )
            )
                .map(partsLine)
                .join("; ")
        );

    for (const origin of origins) {
        await check(origin, () =>
            probePlugin(context, origin, reserved, undefined, layers)
        );

        if (!isPluginPath(origin)) {
            try {
                const line = recordLine(directory, origin);

                context.say(`${line.matches ? "ok" : "failed"} ${line.text}`);

                if (!line.matches) failed = true;
            } catch (error) {
                failed = true;
                context.say(
                    `failed ${origin} version: ${error instanceof Error ? error.message : String(error)}`
                );
            }
        }
    }

    await check("enabled plugins", () =>
        probePlugin(context, undefined, reserved)
    );

    if (failed) throw new Problem("Plugin check failed.");
};
