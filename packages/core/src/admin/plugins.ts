// Owns the plugins in the operator's dashboard: the inventory with bounded, display-only status text, and the
// guarded read routes for plugins loaded by this process.
import { Effect, Layer, Option, Predicate, Schema } from "effect";
import { HaumeaConfig } from "../app/config.ts";
import { envReferences, type PlacedReference } from "../app/config/env.ts";
import { configPath } from "../app/home.ts";
import type { PluginStatusRow } from "../plugins/contribution.ts";
import type { LoadedPlugin } from "../plugins/loaded.ts";
import { Plugins } from "../plugins/load.ts";
import type { Redactor } from "../plugins/redact.ts";
import { redactorOf } from "../plugins/redact/registry.ts";
import { ran } from "../plugins/work.ts";
import { readTrustLock, trustKey, trustMode } from "../plugins/trust.ts";
import {
    frameMissing,
    frameResponse,
    frameView,
    panelList,
    panelView,
    pluginCause,
} from "./panel.ts";
import { routesOn } from "./route.ts";
import { settingsView } from "./settings.ts";
import { shortPath } from "./short-path.ts";

// The inventory and the status text.

const Rows = Schema.Array(
    Schema.Struct({ label: Schema.String, value: Schema.String })
);

const cut = (
    rows: ReadonlyArray<PluginStatusRow>,
    redact: Redactor
): ReadonlyArray<PluginStatusRow> =>
    rows.slice(0, 12).map((row) => {
        const label = redact(row.label).slice(0, 200);

        return { label, value: redact(row.value).slice(0, 200 - label.length) };
    });

/**
 * The status rows of one plugin within `seconds`: checked, redacted and cut, or the failure itself. The dashboard
 * hides the failure (`statusRows`); `haumea plugin check` and a test show it.
 */
export const statusText = (plugin: LoadedPlugin, seconds = 5) =>
    Effect.forEach(
        plugin.statuses ?? [],
        (status) =>
            ran(status, seconds).pipe(
                Effect.flatMap(Schema.decodeUnknownEffect(Rows))
            ),
        { concurrency: "unbounded" }
    ).pipe(Effect.map((groups) => cut(groups.flat(), redactorOf(plugin))));

// A row that fails, or that throws when the host reads it, gives the fixed row. The caller never gets the cause.
const statusRows = (plugin: LoadedPlugin) =>
    statusText(plugin).pipe(
        Effect.catchCause((cause) =>
            Effect.gen(function* () {
                const redact = redactorOf(plugin);

                yield* Effect.logWarning("a plugin's status failed", {
                    plugin: redact(plugin.name),
                    error: redact(pluginCause(cause)),
                });

                return [{ label: "Status", value: "Failed" }];
            })
        )
    );

// What the setup says of a plugin: whether a person accepted its files, and the settings the config gives it.

/** What the inventory reads of the setup a plugin runs in. Absent in a process without a config, such as a test. */
export interface PluginSetup {
    /** The config file: the trust lock is next to it. */
    readonly config: string;
    readonly settings: Readonly<
        Record<string, Readonly<Record<string, Schema.Json>>>
    >;
    readonly references: ReadonlyArray<PlacedReference>;
}

/**
 * Whether a person accepted the files of a plugin. `bundled`: it comes with haumea. `trusted`: the lock has a
 * record of it, and with `pluginTrust: "required"` haumea loaded exactly those bytes. `unchecked`: the lock has
 * none, and the setup does not ask for one.
 */
export type PluginTrustState = "bundled" | "trusted" | "unchecked";

/** The trust of one plugin with the setup's `pluginTrust`, which says what a missing record means. */
export interface PluginTrustView {
    readonly state: PluginTrustState;
    readonly mode: string;
}

const trustOf = (plugin: LoadedPlugin, setup: PluginSetup): PluginTrustView => {
    const mode = trustMode(setup.config);

    if (plugin.bundled === true || plugin.origin === undefined)
        return { state: "bundled", mode };

    try {
        const recorded =
            readTrustLock(setup.config).plugins[
                trustKey(setup.config, plugin.origin)
            ] !== undefined;

        return { state: recorded ? "trusted" : "unchecked", mode };
    } catch {
        // A lock that cannot be read holds no record a person can rely on.
        return { state: "unchecked", mode };
    }
};

const isFields = Schema.is(Schema.Record(Schema.String, Schema.Json));

/**
 * The settings of a plugin: each one the config gives it, then each one its Schema needs that the config does
 * not give (`missing`). A secret is named by its variable and never shown.
 */
const settingsOf = (plugin: LoadedPlugin, setup: PluginSetup) => {
    const entry = setup.settings[plugin.name];

    const given = settingsView(entry, setup.references, [
        "pluginSettings",
        plugin.name,
    ]);

    const schema: unknown = plugin.settingsSchema;

    const required =
        Predicate.hasProperty(schema, "required") &&
        Array.isArray(schema.required)
            ? schema.required.filter(Predicate.isString)
            : [];

    const known =
        Predicate.hasProperty(schema, "properties") &&
        isFields(schema.properties)
            ? Object.keys(schema.properties)
            : [];

    return {
        given,
        // What the plugin could take and the config does not give: a needed one is a fault, another has a default.
        notGiven: known
            .filter((name) => entry?.[name] === undefined)
            .map((name) => ({ name, required: required.includes(name) })),
        faults: (plugin.settingsFaults?.(entry ?? {}) ?? []).map((fault) =>
            redactorOf(plugin)(fault).slice(0, 400)
        ),
    };
};

/**
 * Show only redacted names, origin, notes presence and bounded status text from a loaded plugin. Every part the
 * plugin has is named, so the page can list what a plugin adds and leave out what it does not. With a `setup`,
 * also its trust, its data directory and its settings.
 */
export const pluginView = (
    plugin: LoadedPlugin,
    index = 0,
    setup?: PluginSetup
) => {
    const redact = redactorOf(plugin);

    // Where the plugin keeps its own files. Reading the place makes nothing.
    const dataDir =
        plugin.dataPath === undefined || plugin.bundled === true
            ? undefined
            : plugin.dataPath();

    return Effect.map(statusRows(plugin), (status) => ({
        trust: setup === undefined ? undefined : trustOf(plugin, setup),
        settings: setup === undefined ? undefined : settingsOf(plugin, setup),
        dataDir,
        dataDirShort: dataDir === undefined ? undefined : shortPath(dataDir),
        name: redact(plugin.name),
        origin: plugin.origin,
        originShort:
            plugin.origin === undefined ? undefined : shortPath(plugin.origin),
        bundled: plugin.bundled === true,
        sources: plugin.sources.map((source) => redact(source.kind)),
        tools: plugin.tools.map((tool) => redact(tool.name)),
        hooks: [...new Set(plugin.hooks.flatMap((hook) => Object.keys(hook)))],
        commands: plugin.commands.map((command) => redact(command.name)),
        skills: (plugin.skills ?? []).map((skill) => redact(skill.name)),
        agents: (plugin.agents ?? []).map((agent) => redact(agent.name)),
        models: (plugin.models ?? []).map((model) => redact(model.name)),
        hasNotes: Boolean(plugin.notes),
        hasStart: (plugin.hosts ?? []).some((host) => host.opens),
        status,
        panels: panelList(plugin, index),
    }));
};

// The routes.

/** Read the loaded plugins and their display text through the dashboard's guard. */
export const pluginRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const plugins = yield* Plugins;

            const config = Option.getOrUndefined(
                yield* Effect.serviceOption(HaumeaConfig)
            );

            const setup: PluginSetup | undefined =
                config === undefined
                    ? undefined
                    : {
                          config: configPath(process.env, process.cwd()),
                          settings: config.pluginSettings ?? {},
                          references: envReferences(config),
                      };

            const route = routesOn(port);

            // An index in a request: digits only, or no match.
            const at = (query: URLSearchParams, key: string) => {
                const word = query.get(key) ?? "";

                return /^(0|[1-9][0-9]*)$/.test(word) ? Number(word) : -1;
            };

            const found = (query: URLSearchParams) => {
                const place = {
                    plugin: at(query, "plugin"),
                    panel: at(query, "panel"),
                };

                const plugin = plugins[place.plugin];
                const panel = plugin?.panels?.[place.panel];

                return plugin === undefined || panel === undefined
                    ? undefined
                    : { plugin, panel, place };
            };

            return Layer.mergeAll(
                route("GET", "/api/plugins", () =>
                    Effect.forEach(
                        plugins,
                        (plugin, index) => pluginView(plugin, index, setup),
                        { concurrency: "unbounded" }
                    )
                ),
                route("GET", "/api/plugin-panel", (query) => {
                    const hit = found(query);

                    return hit === undefined
                        ? Effect.succeed({ error: "Panel not found." })
                        : panelView(hit.plugin, hit.panel, hit.place);
                }),
                // The document of one frame block. The dashboard loads it in a sandboxed frame.
                route("GET", "/api/plugin-frame", (query) => {
                    const hit = found(query);

                    return hit === undefined
                        ? Effect.succeed(frameMissing())
                        : frameView(
                              hit.plugin,
                              hit.panel,
                              at(query, "block")
                          ).pipe(
                              Effect.map((document) =>
                                  document === undefined
                                      ? frameMissing()
                                      : frameResponse(document)
                              )
                          );
                })
            );
        })
    );
