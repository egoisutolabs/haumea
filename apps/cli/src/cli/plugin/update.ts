// `haumea plugin update`: install the new package into a staged copy of the dependency tree, check it there, and
// only then switch the home to it. A record on disk makes the switch recoverable after the process exits.
import {
    existsSync,
    readFileSync,
    renameSync,
    writeFileSync,
    readdirSync,
    rmSync,
    copyFileSync,
    mkdirSync,
    mkdtempSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { isPluginPath } from "@haumea/core/plugins/files.ts";
import {
    fingerprintPlugin,
    relocateFingerprint,
    trustLockPath,
    writeTrustLock,
} from "@haumea/core/plugins/trust.ts";
import { trustMode } from "@haumea/core/plugins/trust/runtime.ts";
import { Schema } from "effect";
import { paths, type Context, Problem, setupOf } from "../context.ts";
import {
    installedVersion,
    LOCAL_OPTIONS,
    packageSpec,
    pluginNpm,
} from "./install.ts";
import { pluginNames } from "./load.ts";
import { probePlugin } from "./probe.ts";
import {
    gitSource,
    installedCommit,
    installedHash,
    npmGitSpec,
    packageSources,
    recordSource,
    refuseUnbuilt,
} from "./sources.ts";

/** The only home files a dependency publication may replace. */
const PUBLICATION_FILES = [
    "node_modules",
    "package.json",
    "package-lock.json",
    "npm-shrinkwrap.json",
    "plugins.lock.json",
] as const;

const Publication = Schema.Struct({
    version: Schema.Literal(1),
    committed: Schema.Boolean,
    entries: Schema.Array(
        Schema.Struct({
            name: Schema.Literals(PUBLICATION_FILES),
            previous: Schema.Boolean,
            candidate: Schema.Boolean,
        })
    ),
});

/** A complete plan written before the first installed file moves. */
type Publication = typeof Publication.Type;

/** File moves used by both publication and recovery. */
export interface PublicationFiles {
    readonly rename: (from: string, to: string) => void;
}

/** The record stays in staging until recovery or committed cleanup finishes. */
export const publicationPath = (stage: string): string =>
    join(stage, "publication.json");

/** Read a saved plan strictly before using any of its paths. */
const readPublication = (stage: string): Publication | undefined => {
    const file = publicationPath(stage);

    if (!existsSync(file)) return undefined;

    return Schema.decodeUnknownSync(Schema.fromJsonString(Publication), {
        onExcessProperty: "error",
    })(readFileSync(file, "utf8"));
};

/** Publish a whole plan or commit marker with one rename. */
const writePublication = (
    stage: string,
    record: Publication,
    files: PublicationFiles = { rename: renameSync }
): void => {
    const file = publicationPath(stage);
    const temporary = `${file}.tmp`;
    writeFileSync(temporary, JSON.stringify(record), {
        flag: "wx",
        mode: 0o600,
        flush: true,
    });
    files.rename(temporary, file);
};

/** Restore every possible earlier file, keeping the record and remaining backups if a move fails. */
export const recoverPublication = (
    directory: string,
    stage: string,
    files: PublicationFiles = { rename: renameSync }
): void => {
    const record = readPublication(stage);

    if (record === undefined) return;
    const failures: Array<string> = [];

    if (!record.committed) {
        for (const entry of record.entries.toReversed()) {
            const live = join(directory, entry.name);
            const candidate = join(stage, entry.name);
            const backup = join(stage, "previous", entry.name);

            try {
                if (entry.previous && !existsSync(backup)) continue;

                if (
                    !entry.previous &&
                    (!entry.candidate || existsSync(candidate))
                )
                    continue;

                if (existsSync(live)) {
                    if (existsSync(candidate))
                        throw new Error(
                            `Both live and staged ${entry.name} exist.`
                        );
                    files.rename(live, candidate);
                }

                if (entry.previous) files.rename(backup, live);
            } catch (error) {
                failures.push(String(error));
            }
        }
    }

    if (failures.length !== 0)
        throw new Error(
            `Restoration is incomplete. Earlier files remain at ${join(stage, "previous")}. Run haumea plugin check for this setup to restore them. ${failures.join("; ")}`
        );

    // Remove the record last: an interrupted cleanup must still have a durable owner.
    for (const name of readdirSync(stage))
        if (name !== "publication.json")
            rmSync(join(stage, name), { recursive: true, force: true });
    rmSync(publicationPath(stage));
    rmSync(stage, { recursive: true, force: true });
};

/** Recover unfinished switches before checking or starting another package update. */
export const recoverPluginUpdates = (context: Context): void => {
    const { directory, config } = paths(context);

    if (!existsSync(directory)) return;

    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith(".plugin-update-"))
            continue;
        const stage = join(directory, entry.name);

        if (!existsSync(publicationPath(stage))) continue;

        try {
            recoverPublication(directory, stage);
            context.say(`Recovered plugin publication at ${stage}.`);
        } catch (error) {
            throw new Error(
                `${String(error)} Retry with HAUMEA_CONFIG='${config.replaceAll("'", "'\\''")}' haumea plugin check.`
            );
        }
    }
};

const MANIFESTS = ["package.json", "package-lock.json", "npm-shrinkwrap.json"];

/** Copy npm's dependency records into a private staging directory on the home's filesystem. */
export const stagePlugin = (directory: string): string => {
    const stage = mkdtempSync(join(directory, ".plugin-update-"));

    try {
        for (const name of MANIFESTS) {
            const file = join(directory, name);

            if (existsSync(file)) copyFileSync(file, join(stage, name));
        }

        return stage;
    } catch (error) {
        rmSync(stage, { recursive: true, force: true });
        throw error;
    }
};

/** Publish a checked tree and its trust lock, retaining a disk plan until the switch commits. */
export const publishDependencyTree = (
    directory: string,
    stage: string,
    files: PublicationFiles = {
        rename: renameSync,
    }
): void => {
    const previous = join(stage, "previous");
    mkdirSync(previous);

    const record = {
        version: 1 as const,
        committed: false,
        entries: PUBLICATION_FILES.map((name) => ({
            name,
            previous: existsSync(join(directory, name)),
            candidate: existsSync(join(stage, name)),
        })),
    };

    try {
        writePublication(stage, record, files);

        for (const {
            name,
            previous: hadPrevious,
            candidate,
        } of record.entries) {
            const live = join(directory, name);
            const next = join(stage, name);

            if (hadPrevious) files.rename(live, join(previous, name));

            if (candidate) files.rename(next, live);
        }

        writePublication(stage, { ...record, committed: true }, files);
    } catch (error) {
        try {
            recoverPublication(directory, stage, files);
        } catch (recovery) {
            throw new Error(`${String(error)} ${String(recovery)}`);
        }

        throw error;
    }

    recoverPublication(directory, stage, files);
};

/** Remove unused staging only when no saved publication still owns its backups. */
export const discardPluginStage = (stage: string): void => {
    if (!existsSync(publicationPath(stage)))
        rmSync(stage, { recursive: true, force: true });
};

/** Preserve other approvals and hash the candidate using the paths it will have after publication. */
export const stagePluginTrust = (
    config: string,
    stage: string,
    name: string,
    write: typeof writeTrustLock = writeTrustLock
): void => {
    if (!existsSync(trustLockPath(config))) return;
    const stagedConfig = join(stage, "haumea.json");
    copyFileSync(trustLockPath(config), trustLockPath(stagedConfig));
    const file = createRequire(stagedConfig).resolve(name);

    const record = fingerprintPlugin(
        stagedConfig,
        {
            name,
            origin: name,
            file,
            disabled: false,
        },
        trustMode(config) === "required"
    );

    write(stagedConfig, {
        [name]: relocateFingerprint(record, stagedConfig, config),
    });
};

interface UpdateFiles extends PublicationFiles {
    readonly writeTrust: typeof writeTrustLock;
}

const updateOne = async (
    context: Context,
    spec: string,
    reserved: ReadonlySet<string>,
    files: UpdateFiles
): Promise<void> => {
    const { name, version } = packageSpec(spec);
    const { directory, config } = paths(context);
    const previous = installedVersion(directory, name);
    const source = packageSources(directory)[name];
    const stage = stagePlugin(directory);

    try {
        // A package of a folder or of a git repository is installed from there again; any other from its registry.
        if (source?.kind === "local") {
            refuseUnbuilt(source.path);
            await pluginNpm(
                context,
                "install",
                source.path,
                stage,
                LOCAL_OPTIONS
            );
        } else
            await pluginNpm(
                context,
                "install",
                source?.kind === "git"
                    ? npmGitSpec(source.url, version ?? source.ref)
                    : `${name}@${version ?? "latest"}`,
                stage
            );
        const installed = installedVersion(stage, name);
        // Check the updated plugin even when disabled, then check all enabled plugins together.
        const parts = await probePlugin(context, name, reserved, stage);
        await probePlugin(context, undefined, reserved, stage);
        stagePluginTrust(config, stage, name, files.writeTrust);
        publishDependencyTree(directory, stage, files);

        if (source?.kind === "local")
            recordSource(directory, name, {
                ...source,
                hash: installedHash(directory, name),
            });

        if (source?.kind === "git")
            recordSource(
                directory,
                name,
                gitSource(
                    source.url,
                    source.ref,
                    installedCommit(directory, name)
                )
            );

        context.say(
            `Updated ${name} from ${previous} to ${installed}${source === undefined ? "" : ` from ${source.kind === "local" ? `the folder ${source.path}` : source.url}`}. ok ${parts}. Restart haumea to load it.`
        );
    } catch (error) {
        throw new Problem(
            `Update of ${name} failed: ${error instanceof Error ? error.message : String(error)}. Retry recovery with HAUMEA_CONFIG='${config.replaceAll("'", "'\\''")}' haumea plugin check.`
        );
    } finally {
        discardPluginStage(stage);
    }
};

/** Update one configured package, or all configured packages, without changing activation. */
export const updatePlugins = async (
    context: Context,
    spec: string | undefined,
    reserved: ReadonlySet<string>,
    files: UpdateFiles = { rename: renameSync, writeTrust: writeTrustLock }
): Promise<void> => {
    recoverPluginUpdates(context);

    const names = pluginNames(setupOf(context)).filter(
        (name) => !isPluginPath(name)
    );

    if (spec !== undefined && !names.includes(packageSpec(spec).name))
        throw new Problem(
            `No configured package plugin ${packageSpec(spec).name}.`
        );
    const selected = spec === undefined ? names : [spec];
    let failed = false;

    for (const name of selected) {
        recoverPluginUpdates(context);

        try {
            await updateOne(context, name, reserved, files);
        } catch (error) {
            failed = true;
            context.say(error instanceof Error ? error.message : String(error));
        }
    }

    if (failed) throw new Problem("Plugin update failed.");

    if (selected.length === 0) context.say("No package plugins to update.");
};
