// Owns the parts of a plugin as the host holds them: `BoundParts`, each with its Effects bound to the plugin's
// host (`declared/plugin.ts` is what an author writes), and what a plugin's default export may answer.
// `validate.ts` checks an answer; `loaded.ts` collects it.
import type { AgentTool } from "../agent/tool.ts";
import type { SourceKind } from "../sources/kind.ts";
import type { PluginAgent } from "./agent.ts";
import type { PluginCommand } from "./command.ts";
import type { PluginHost } from "./declared/host.ts";
import type { DeclaredSource } from "./declared/parts.ts";
import type { BaseServices } from "./declared/services.ts";
import type { PluginHooks } from "./hooks.ts";
import type { PluginModel } from "./models.ts";
import type { PluginNotesFunction } from "./notes.ts";
import type { PluginPanel } from "./panel.ts";
import type { Work } from "./work.ts";
import type { PluginSkill } from "./skills.ts";

/** A text row for the operator's dashboard. It gives no permission. */
export interface PluginStatusRow {
    readonly label: string;
    readonly value: string;
}

/** Read display text, bound to the plugin's host. The host limits its time and output. */
export type PluginStatus = () => Work<ReadonlyArray<PluginStatusRow>>;

/** The plugin contract version. Change it when an existing part changes meaning or is removed. */
export const PLUGIN_API_VERSION = 1;

/** The parts of a plugin, bound to its host. Each one is optional. */
export interface BoundParts {
    /** The plugin's name in messages and in `haumea plugin list`. The default is its file or package. */
    readonly name?: string;
    /**
     * Facts for the worker prompt. No permission; at most 2000 characters per plugin. A function is called with
     * the Ticket's facts each time the Ticket's prompt is built, so its notes can change while haumea runs.
     */
    readonly notes?: string | PluginNotesFunction;
    /** Named guidance read on demand. It grants no permission. */
    readonly skills?: ReadonlyArray<PluginSkill>;
    /** The contract this plugin expects. Omit it to use the host's current version. */
    readonly api?: number;
    /** Display-only rows in the dashboard. The host waits at most five seconds. */
    readonly status?: PluginStatus;
    /** Display-only dashboard panels; pinned panels also appear on Overview. */
    readonly panels?: ReadonlyArray<PluginPanel>;
    readonly sources?: ReadonlyArray<SourceKind>;
    /** Tools for the agents (`haumea.tool`). The Policy's tool rules decide each call. */
    readonly tools?: ReadonlyArray<AgentTool>;
    readonly hooks?: PluginHooks;
    readonly commands?: ReadonlyArray<PluginCommand>;
    /** Named OpenAI-compatible endpoints. They grant no tool permission. */
    readonly models?: ReadonlyArray<PluginModel>;
    readonly agents?: ReadonlyArray<PluginAgent>;
    /** Where the parts of this plugin run, with its Layer and its scoped start. `haumea.plugin` sets it. */
    readonly host?: PluginHost;
}

/** The mark of the parts that `definePlugin` made: it tells them from a Source kind. */
export const TAG = "haumea/Plugin";

/** The parts of a plugin, marked so that the loader can tell them from a Source kind. */
export interface Contribution extends BoundParts {
    readonly _tag: typeof TAG;
}

/** The parts that haumea bound itself. An object that only looks like them is not in it. */
const bound = new WeakSet<object>();

/**
 * Mark the bound parts of a plugin. Only haumea makes them (`haumea.plugin`, `haumea.configure`): the functions
 * of bound parts run in the host's own fiber, so each one must be work that a plugin's host confined.
 */
export const definePlugin = (parts: BoundParts): Contribution => {
    const made: Contribution = { ...parts, _tag: TAG };

    bound.add(made);

    return made;
};

/** Whether haumea itself bound these parts, and not a plugin that wrote an object of their form. */
export const isBound = <Part extends object>(part: Part): boolean =>
    bound.has(part);

/** One thing a plugin's default export answers: its parts, or a Source kind of either form. */
export type AnsweredPart =
    | SourceKind
    | Contribution
    | DeclaredSource<BaseServices>;

/** What the default export of a plugin answers: one of them, or a list. */
export type PluginAnswer = AnsweredPart | ReadonlyArray<AnsweredPart>;
