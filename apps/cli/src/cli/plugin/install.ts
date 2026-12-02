// `haumea plugin add` and `haumea plugin remove`: npm owns the exact dependency record of the home, and the config
// keeps only the package's name. The package specifications, versions and npm calls are here too.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { disabledPlugins, isPluginPath } from "@haumea/core/plugins/files.ts";
import { Schema } from "effect";
import { paths, Problem, type Context, setupOf } from "../context.ts";
import { readSetup, writeSetup } from "../setup-file.ts";
import { pluginNames } from "./load.ts";
import {
    dependencies,
    gitSource,
    installedCommit,
    installedHash,
    installSpec,
    npmGitSpec,
    recordSource,
    refuseUnbuilt,
} from "./sources.ts";

/** Split an npm name from its optional version or tag. Paths and options are refused. */
export const packageSpec = (spec: string) => {
    const match =
        /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@([^\s]+))?$/.exec(
            spec
        );

    const name = match?.[1];

    if (name === undefined)
        throw new Problem(
            "Give an npm package name, optionally with a version or tag."
        );

    return { name, version: match?.[2] };
};

/** Read the installed version from this home's package, even if exports hide its manifest. */
export const installedVersion = (directory: string, name: string): string =>
    Schema.decodeUnknownSync(
        Schema.fromJsonString(Schema.Struct({ version: Schema.String }))
    )(
        readFileSync(
            join(
                directory,
                "node_modules",
                packageSpec(name).name,
                "package.json"
            ),
            "utf8"
        )
    ).version;

/** Read npm's dependency record. An old home can have no record yet. */
export const recordedVersion = (
    directory: string,
    name: string
): string | undefined => {
    const manifest = readSetup(join(directory, "package.json")) ?? {};

    return Schema.decodeUnknownSync(
        Schema.Record(Schema.String, Schema.String)
    )(manifest["dependencies"] ?? {})[name];
};

/**
 * npm installs no peer dependency into a home, and asks no registry for one. A plugin package names
 * `@haumea/core` and `effect` as peers because the host provides them: a plugin's import of either resolves to
 * the copy that the running haumea has (`host-imports.ts` of core), so a copy in the home would never run, and
 * `@haumea/core` may be in no registry at all. Every npm call of a home takes the same option, so a later install
 * does not ask for the peers of a package that is there already.
 */
export const HOST_PEERS = ["--legacy-peer-deps"];

/** Run npm through the context and surface its output and failures. */
export const pluginNpm = async (
    context: Context,
    action: "install" | "uninstall",
    spec: string,
    directory = paths(context).directory,
    /** More options for npm, such as `--install-links` for a folder. */
    options: ReadonlyArray<string> = []
): Promise<void> => {
    if (context.system === undefined)
        throw new Problem("This command needs a computer to run npm on.");

    const { code, text } = await context.system.run("npm", [
        action,
        ...HOST_PEERS,
        ...(action === "install" ? ["--save-exact", ...options] : []),
        "--prefix",
        directory,
        spec,
    ]);

    if (text.trim() !== "") context.say(text.trimEnd());

    if (code !== 0) throw new Problem(`npm ${action} ended with ${code}.`);
};

/** npm copies a folder's files into the home, as it does for a published package: the installed copy is what runs. */
export const LOCAL_OPTIONS = ["--install-links"];

/** Put an installed package's name into the config's `plugins`. */
const configure = (context: Context, name: string): void => {
    const { config } = paths(context);
    const setup = setupOf(context);

    writeSetup(config, {
        ...setup,
        plugins: [...new Set([...pluginNames(setup), name])],
    });
};

const refuseConfigured = (context: Context, name: string): void => {
    if (pluginNames(setupOf(context)).includes(name))
        throw new Problem(`The package ${name} is already in the config.`);
};

/** Install a package from an npm registry. */
const addFromRegistry = async (
    context: Context,
    spec: string
): Promise<string> => {
    const { name } = packageSpec(spec);

    refuseConfigured(context, name);
    context.say(`The package ${name} runs with everything haumea can reach.`);
    await pluginNpm(context, "install", spec);

    // The version is read before the config changes: a package that is not there is not configured.
    const version = installedVersion(paths(context).directory, name);

    configure(context, name);
    context.say(
        `Added the plugin ${name}@${version}. Restart haumea to load it.`
    );

    return name;
};

/** Install the package of a folder, as npm would install it once it is published: a copy of its files. */
const addFromFolder = async (
    context: Context,
    path: string,
    name: string
): Promise<string> => {
    const { directory } = paths(context);

    refuseConfigured(context, name);
    refuseUnbuilt(path);
    context.say(
        `The package ${name} of the folder ${path} runs with everything haumea can reach.`
    );
    await pluginNpm(context, "install", path, directory, LOCAL_OPTIONS);

    const version = installedVersion(directory, name);

    recordSource(directory, name, {
        kind: "local",
        path,
        hash: installedHash(directory, name),
    });
    configure(context, name);
    context.say(
        `Added the plugin ${name}@${version} from the folder ${path}. haumea runs a copy of its files as they are now: after a change there (and its build), install it again with \`haumea plugin update ${name}\`. Restart haumea to load it.`
    );

    return name;
};

/** Install a package from a git repository, through npm. Its name is the one npm adds to the home. */
const addFromGit = async (
    context: Context,
    url: string,
    ref: string | undefined
): Promise<string> => {
    const { directory } = paths(context);
    const before = dependencies(directory);

    context.say(`The package of ${url} runs with everything haumea can reach.`);
    await pluginNpm(context, "install", npmGitSpec(url, ref));

    const after = dependencies(directory);

    const name = Object.keys(after).find(
        (each) => after[each] !== before[each]
    );

    if (name === undefined)
        throw new Problem(
            `npm installed nothing new from ${url}. Is this package in the home already? \`haumea plugin list\` shows the plugins.`
        );

    const commit = installedCommit(directory, name);
    const version = installedVersion(directory, name);

    recordSource(directory, name, gitSource(url, ref, commit));
    configure(context, name);
    context.say(
        `Added the plugin ${name}@${version} from ${url}${commit === undefined ? "" : ` at commit ${commit.slice(0, 12)}`}. Restart haumea to load it.`
    );

    return name;
};

/**
 * Install a plugin package and keep only its resolvable name in the config: from an npm registry, from a local
 * folder, or from a git repository. Answers the package's name.
 */
export const addPlugin = async (
    context: Context,
    spec: string
): Promise<string> => {
    const from = installSpec(spec, context.cwd);

    if (from.kind === "local")
        return addFromFolder(context, from.path, from.name);

    return from.kind === "git"
        ? addFromGit(context, from.url, from.ref)
        : addFromRegistry(context, from.spec);
};

/** Uninstall packages before removing their config and activation records. Keep local files. */
export const removePlugin = async (
    context: Context,
    name: string
): Promise<void> => {
    const setup = setupOf(context);
    const names = pluginNames(setup);

    if (!names.includes(name))
        throw new Problem(`No configured plugin ${name}.`);
    const { config, directory } = paths(context);

    const identity = (entry: string) =>
        isPluginPath(entry) ? resolve(directory, entry) : entry;

    const kept = disabledPlugins(config).filter(
        (entry) => identity(entry.origin) !== identity(name)
    );

    if (!isPluginPath(name)) {
        packageSpec(name);
        await pluginNpm(context, "uninstall", name);
        recordSource(directory, name);
        context.say(`Uninstalled the package ${name}.`);
    }

    const next = { ...setup, plugins: names.filter((entry) => entry !== name) };
    writeSetup(
        config,
        setup["disabledPlugins"] === undefined
            ? next
            : { ...next, disabledPlugins: kept }
    );
    context.say(`Removed ${name} from the config. Restart haumea to apply it.`);
};
