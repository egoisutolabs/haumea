// `haumea plugin list`: join each discovered origin with its loaded parts. The code of a disabled plugin is not
// imported, and an origin is described without its package.json being a public export.
import { createRequire } from "node:module";
import { PLUGIN_API_VERSION } from "@haumea/core/plugins/api.ts";
import { partsLine, type LoadedPlugin } from "@haumea/core/plugins/loaded.ts";
import {
    isPluginPath,
    type PluginEntry,
    pluginEntries,
} from "@haumea/core/plugins/files.ts";
import { packageManifest } from "@haumea/core/plugins/trust.ts";
import { BUNDLED } from "../../bundled.ts";
import { paths, type Context } from "../context.ts";
import { readSetup } from "../setup-file.ts";
import { pluginNames, pluginsOf } from "./load.ts";

/** Where a plugin comes from, for people and scripts. */
export type PluginOrigin =
    | { readonly kind: "bundled"; readonly package: string }
    | { readonly kind: "file"; readonly path: string }
    | {
          readonly kind: "package";
          readonly package: string;
          readonly version?: string;
          readonly path?: string;
      };

/** Read the owning package manifest even when its exports hide package.json. */
export const pluginOrigin = (
    config: string,
    entry: PluginEntry
): PluginOrigin => {
    if (isPluginPath(entry.origin)) return { kind: "file", path: entry.origin };
    const base = { kind: "package", package: entry.origin } as const;
    let path = entry.file;

    if (path === undefined) {
        try {
            path = createRequire(config).resolve(entry.origin);
        } catch {
            return base;
        }
    }

    const owner = packageManifest(entry.origin, path);

    return owner === undefined
        ? { ...base, path }
        : { ...base, path, version: owner.version };
};

/** Format the same origin fields that JSON inventory exposes. */
const originLine = (origin: PluginOrigin): string => {
    if (origin.kind === "bundled") return `bundled ${origin.package}`;

    if (origin.kind === "file") return origin.path;

    return `${origin.package}@${origin.version ?? "unknown version"}${origin.path === undefined ? "" : ` (${origin.path})`}`;
};

/** An inventory entry keeps its activation key separate from its display name. */
export interface PluginInventory {
    readonly id: string;
    readonly name: string;
    readonly disabled: boolean;
    readonly origin: PluginOrigin;
    readonly sources: ReadonlyArray<string>;
    readonly tools: ReadonlyArray<string>;
    readonly skills: ReadonlyArray<string>;
    readonly hooks: ReadonlyArray<string>;
    readonly commands: ReadonlyArray<string>;
    readonly models: ReadonlyArray<string>;
    readonly agents: ReadonlyArray<string>;
    /** The plugin's data directory, where `haumea.dataDir` and `haumea.store` keep their files. */
    readonly dataDir?: string;
    readonly partsLine: string;
}

const describe = (
    id: string,
    name: string,
    origin: PluginOrigin,
    parts?: LoadedPlugin
): PluginInventory => {
    const dataDir = parts?.dataPath?.();

    const entry = {
        id,
        name: parts?.name ?? name,
        disabled: parts === undefined,
        origin,
        sources: parts?.sources.map((source) => source.kind) ?? [],
        tools: parts?.tools.map((tool) => tool.name) ?? [],
        skills: parts?.skills?.map((skill) => skill.name) ?? [],
        hooks: parts?.hooks.flatMap((hook) => Object.keys(hook)) ?? [],
        commands: parts?.commands.map((command) => command.name) ?? [],
        models: parts?.models?.map((model) => model.name) ?? [],
        agents: parts?.agents?.map((agent) => agent.name) ?? [],
        // Listing does not build a plugin that reads settings, so it has no parts to show: say which command does.
        partsLine: `${parts === undefined ? `${name}: disabled (parts not loaded)` : `${partsLine(parts)}${parts.settingsPending === true ? "; run `haumea plugin check` to see them" : ""}`} [${originLine(origin)}]${dataDir === undefined ? "" : ` data: ${dataDir}`}`,
    };

    return dataDir === undefined ? entry : { ...entry, dataDir };
};

/** Inventory enabled parts and every disabled origin in loading order. */
export const pluginInventory = async (
    context: Context,
    reserved: ReadonlySet<string>
): Promise<ReadonlyArray<PluginInventory>> => {
    const { config } = paths(context);
    const entries = pluginEntries(config, pluginNames(readSetup(config) ?? {}));
    // A plugin with settings is built when its settings resolve, so that its parts are listed. When one cannot
    // be built (a secret that is not set, settings that are not complete), the list has the names only.

    const loaded =
        (await pluginsOf(context, reserved, true).catch(() => undefined)) ??
        (await pluginsOf(context, reserved));

    let index = BUNDLED.length;

    return [
        ...BUNDLED.map((entry, at) =>
            describe(
                entry.name,
                entry.name,
                { kind: "bundled", package: entry.name },
                loaded[at]
            )
        ),
        ...entries.map((entry) =>
            describe(
                entry.origin,
                entry.name,
                pluginOrigin(config, entry),
                entry.disabled ? undefined : loaded[index++]
            )
        ),
        ...loaded
            .slice(index)
            .map((parts) =>
                describe(
                    parts.origin ?? parts.name,
                    parts.name,
                    { kind: "file", path: parts.origin ?? parts.name },
                    parts
                )
            ),
    ];
};

/** Print one inventory in text or JSON with matching origin and status fields. */
export const listPlugins = async (
    context: Context,
    reserved: ReadonlySet<string>,
    json: boolean
): Promise<void> => {
    const plugins = await pluginInventory(context, reserved);

    if (json)
        context.say(
            JSON.stringify({ apiVersion: PLUGIN_API_VERSION, plugins })
        );
    else {
        context.say(`plugin API ${PLUGIN_API_VERSION}`);

        for (const entry of plugins) context.say(entry.partsLine);
    }
};
