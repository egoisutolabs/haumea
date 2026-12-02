// Owns the loaded form of a plugin: its collection from what the plugin answered, and its one line for a person.
import { type JsonSchema, Predicate, type Schema } from "effect";
import type { AgentTool } from "../agent/tool.ts";
import type { SourceKind } from "../sources/kind.ts";
import type { PluginAgent } from "./agent.ts";
import { type LoadedCommand, loadedCommand } from "./command.ts";
import type { PluginHost } from "./declared/host.ts";
import { isDeclared } from "./declared/made.ts";
import { hostPlugin } from "./declared/plugin.ts";
import { pluginData, temporaryDataRoot } from "./data.ts";
import {
    type AnsweredPart,
    type Contribution,
    hostOf,
    isBound,
    PLUGIN_API_VERSION,
    type PluginAnswer,
    type PluginStatus,
    TAG,
} from "./contribution.ts";
import type { PluginHooks } from "./hooks.ts";
import type { PluginModel } from "./models.ts";
import { PluginFaults } from "./fault.ts";
import { checkedNotes, type PluginNotesFunction } from "./notes.ts";
import { panelConflict, type PluginPanel } from "./panel.ts";
import { redactorOf } from "./redact/registry.ts";
import type { PluginSkill } from "./skills.ts";
import { partProblems } from "./validate.ts";

/** One loaded plugin: every part it adds, with the name that messages give it. */
export interface LoadedPlugin {
    readonly name: string;
    readonly origin?: string;
    /** The plugin comes with the command. Absent: it is one of the setup's own. */
    readonly bundled?: boolean;
    readonly statuses?: ReadonlyArray<PluginStatus>;
    readonly panels?: ReadonlyArray<PluginPanel>;
    readonly notes?: string;
    /** The functions that give notes for one Ticket, asked when its prompt is built. */
    readonly noteFunctions?: ReadonlyArray<PluginNotesFunction>;
    /**
     * For a plugin made with `haumea.configure`: every fault of one `pluginSettings` entry against the plugin's
     * settings Schema, in plain sentences. None: the entry fits. It builds nothing.
     */
    readonly settingsFaults?: (
        entry: Readonly<Record<string, Schema.Json>>
    ) => ReadonlyArray<string>;
    /**
     * For a plugin made with `haumea.configure`: its settings Schema as JSON Schema, with its local definitions.
     * A command lists the settings from it, and the config check reads `pluginSettings.<name>` against it.
     */
    readonly settingsSchema?: JsonSchema.JsonSchema;
    /**
     * Where the plugin's data directory is, or will be: `state/plugins/<file or package name>/`. Reading it makes
     * nothing. Absent for a plugin that no loader placed.
     */
    readonly dataPath?: () => string;
    readonly skills?: ReadonlyArray<PluginSkill>;
    /** Listing deferred construction until settings are supplied. */
    readonly settingsPending?: boolean;
    readonly sources: ReadonlyArray<SourceKind>;
    readonly tools: ReadonlyArray<AgentTool>;
    readonly hooks: ReadonlyArray<PluginHooks>;
    readonly commands: ReadonlyArray<LoadedCommand>;
    readonly models?: ReadonlyArray<PluginModel>;
    readonly agents?: ReadonlyArray<PluginAgent>;
    /** The hosts of the plugin's parts (`haumea.plugin`): each has the Layer and the start to open for serving. */
    readonly hosts?: ReadonlyArray<PluginHost>;
}

/** Whether an answered part says that it is bound parts. Only `isBound` says whether haumea made it. */
const isContribution = (
    part: SourceKind | Contribution
): part is Contribution =>
    Predicate.hasProperty(part, "_tag") && part._tag === TAG;

/** The data directory of a plugin that no loader placed: a temporary one, made only when a command reads it. */
const UNPLACED = pluginData(temporaryDataRoot(), "plugin").dir;

/**
 * The parts of an answer under one name. `origin` is the file or the package the answer came from, and `dataDir`
 * gives the plugin's data directory to its commands.
 */
export const loadedPlugin = (
    origin: string,
    answer: PluginAnswer,
    dataDir: () => string = UNPLACED
): LoadedPlugin => {
    // The answer is read one time: a list that a plugin changes later is no list of the host.
    const answered: ReadonlyArray<AnsweredPart> = Array.from([answer].flat());

    // Every fault of every part is found before any of it is used, so one run tells them all.
    const faults = answered.flatMap((part) => {
        // A Source kind of the simple form is checked by its constructor, when it is bound below.
        if (isDeclared(part, "haumea/Source")) return [];

        if (!Predicate.isObject(part))
            return [
                "it must answer a Source kind, `haumea.plugin({ ... })`, or a list of them",
            ];

        const version =
            isContribution(part) &&
            part.api !== undefined &&
            part.api !== PLUGIN_API_VERSION
                ? [
                      `The plugin ${part.name ?? origin} requires API ${part.api}; haumea provides API ${PLUGIN_API_VERSION}.`,
                  ]
                : [];

        return [...partProblems(part), ...version];
    });

    if (faults.length > 0) throw new PluginFaults(faults);

    // A Source kind that the plugin answered by itself is a plugin of that one kind: its functions run through
    // a host as the functions of every other part do.
    const named = answered.map((part) =>
        isBound(part) ? part : hostPlugin({ sources: [part] })
    );

    const name = named.find((part) => part.name !== undefined)?.name ?? origin;
    const panels = named.flatMap((part) => part.panels ?? []);
    const panelProblem = panelConflict(panels);
    let notes = "";
    let notesProblem: string | undefined;

    try {
        notes = checkedNotes(name, named);
    } catch (error) {
        notesProblem = error instanceof Error ? error.message : String(error);
    }

    const limits = [notesProblem, panelProblem].flatMap((problem) =>
        problem === undefined ? [] : [problem]
    );

    if (limits.length > 0) throw new PluginFaults(limits);

    const noteFunctions = named.flatMap((part) =>
        Predicate.isFunction(part.notes) ? [part.notes] : []
    );

    const loaded: LoadedPlugin = {
        name,
        origin,
        panels,
        statuses: named.flatMap((part) =>
            part.status === undefined ? [] : [part.status]
        ),
        sources: named.flatMap((part) => part.sources ?? []),
        tools: named.flatMap((part) => part.tools ?? []),
        skills: named.flatMap((part) => part.skills ?? []),
        hooks: named.flatMap((part) =>
            part.hooks === undefined ? [] : [part.hooks]
        ),
        commands: named.flatMap((part) =>
            (part.commands ?? []).map((command) =>
                loadedCommand(command, dataDir)
            )
        ),
        models: named.flatMap((part) => part.models ?? []),
        agents: named.flatMap((part) => part.agents ?? []),
        hosts: named.flatMap((part) => {
            const host = hostOf(part);

            return host === undefined ? [] : [host];
        }),
    };

    const noted = notes === "" ? loaded : { ...loaded, notes };

    return noteFunctions.length === 0 ? noted : { ...noted, noteFunctions };
};

/**
 * One line for a person: the plugin's name, and what it adds by name. Notes, status and start have no name, so the
 * line only says the plugin has them. A secret in a name is replaced.
 */
export const partsLine = (plugin: LoadedPlugin): string => {
    if (plugin.settingsPending) return `${plugin.name}: parts need settings`;

    const redact = redactorOf(plugin);

    const hooks = plugin.hooks.flatMap((hook) => Object.keys(hook));

    const groups = [
        ["Source kinds", plugin.sources.map((kind) => kind.kind)],
        ["tools", plugin.tools.map((tool) => tool.name)],
        ["skills", (plugin.skills ?? []).map((skill) => skill.name)],
        ["hooks", hooks],
        ["commands", plugin.commands.map((command) => command.name)],
        ["panels", (plugin.panels ?? []).map((panel) => panel.id)],
        ["models", (plugin.models ?? []).map((model) => model.name)],
        ["agents", (plugin.agents ?? []).map((agent) => agent.name)],
    ] as const;

    const named = groups.flatMap(([what, names]) =>
        names.length === 0 ? [] : [`${what} ${names.map(redact).join(", ")}`]
    );

    // These parts have no name of their own: the line says only that the plugin has them.
    const unnamed = [
        [
            "notes",
            plugin.notes !== undefined ||
                (plugin.noteFunctions ?? []).length > 0,
        ],
        ["status", (plugin.statuses ?? []).length > 0],
        ["start", (plugin.hosts ?? []).some((host) => host.opens)],
    ] as const;

    const listed = [
        ...named,
        ...unnamed.flatMap(([what, has]) => (has ? [what] : [])),
    ];

    return `${plugin.name}: ${listed.length === 0 ? "adds nothing" : listed.join("; ")}`;
};
