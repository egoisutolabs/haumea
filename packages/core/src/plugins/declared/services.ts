// Owns the services that haumea hands to a plugin's Effect: the tags an author yields, and what each one exposes.
// Every one is a read-only fact or the plugin's own thing. None is a handle on the Engine, the state or the Policy.
import { Context, Data, type Effect, type Schema, type Scope } from "effect";
import type { HttpClient } from "effect/http";
import type { TicketFacts } from "../../agent/tool.ts";
import type { CommandContext } from "../command.ts";

/** The tool call that is running: its identity, its deadline and its progress line. */
export class ToolCall extends Context.Service<
    ToolCall,
    {
        /** The id of the call. It stays the same when a cut call is looked up again: use it as an idempotency key. */
        readonly id: string;
        /** The name of the tool that runs. */
        readonly tool: string;
        /** Seconds the host waits for this call before it interrupts it. */
        readonly timeoutSeconds: number;
        /** When the host interrupts the call, in milliseconds of the host's Clock. */
        readonly deadline: number;
        /** Show one line to a person who watches the Ticket. It is a preview in memory: nothing stores it. */
        readonly progress: (text: string) => Effect.Effect<void>;
    }
>()("haumea/plugin/ToolCall") {}

/** The facts of the Ticket that the running part works for: `id`, `title` and `source`. No handle on the Ticket. */
export class CurrentTicket extends Context.Service<
    CurrentTicket,
    TicketFacts
>()("haumea/plugin/CurrentTicket") {}

/** A plugin's store or data directory could not be read or written. `message` names the file. */
export class PluginDataError extends Data.TaggedError("PluginDataError")<{
    readonly message: string;
}> {}

/** A named store of JSON values in the plugin's data directory. Every call reads or writes the file. */
export interface PluginStore {
    readonly get: (
        key: string
    ) => Effect.Effect<Schema.Json | undefined, PluginDataError>;
    readonly set: (
        key: string,
        value: Schema.Json
    ) => Effect.Effect<void, PluginDataError>;
    /** Answers whether the key was there. */
    readonly delete: (key: string) => Effect.Effect<boolean, PluginDataError>;
    readonly entries: Effect.Effect<
        ReadonlyArray<readonly [string, Schema.Json]>,
        PluginDataError
    >;
}

/** The plugin's own data: its directory and its stores. Another plugin's data is not reachable through it. */
export class PluginData extends Context.Service<
    PluginData,
    {
        /**
         * The plugin's directory: `state/plugins/<the plugin's file or package name>/` in the home. It is made, for
         * the owner only, when first read. It is the plugin's convenience and not haumea's durable state: nothing
         * in it is in a transaction with the Journal.
         */
        readonly dir: Effect.Effect<string, PluginDataError>;
        /** A small store of JSON values by key, one file in the directory. One process writes it; many may read it. */
        readonly store: (name: string) => PluginStore;
    }
>()("haumea/plugin/PluginData") {}

/** The command that runs: the words after its name, and what the command line gives. */
export class CurrentCommand extends Context.Service<
    CurrentCommand,
    Omit<CommandContext, "say"> & {
        /** The words after the command's name. */
        readonly words: ReadonlyArray<string>;
        /** Print one text for the person. */
        readonly say: (text: string) => Effect.Effect<void>;
        /** The plugin's data directory, the same one as `PluginData.dir`. */
        readonly dataDir: string;
    }
>()("haumea/plugin/CurrentCommand") {}

/** The settings tag of one plugin: a service class with the plugin's name and the Schema of its entry. */
export type SettingsClass<Self, Name extends string, S> = Context.ServiceClass<
    Self,
    `haumea/plugin/Settings/${Name}`,
    S
> & {
    /** The plugin's name: the key of its entry in `pluginSettings`. */
    readonly plugin: Name;
    readonly schema: Schema.Codec<S, Schema.Json>;
};

/**
 * Declare a plugin's settings as a service: `class RotaSettings extends Settings<RotaSettings>()("rota",
 * Schema.Struct({ token: Schema.String })) {}`. The host decodes the plugin's entry of `pluginSettings` with the
 * Schema before any part is built, and every part of that plugin reads the value with `yield* RotaSettings`.
 */
export const Settings =
    <Self>() =>
    <const Name extends string, S>(
        plugin: Name,
        schema: Schema.Codec<S, Schema.Json>
    ): SettingsClass<Self, Name, S> =>
        Object.assign(
            Context.Service<Self, S>()(`haumea/plugin/Settings/${plugin}`),
            { plugin, schema }
        );

/** What every part of a plugin can require from haumea. */
export type BaseServices = PluginData | HttpClient.HttpClient | Scope.Scope;

/** What a tool's `run` and `reconcile` can require. */
export type ToolServices = BaseServices | ToolCall | CurrentTicket;

/** What a `toolCall` or `toolResult` hook and a notes function can require. */
export type TicketServices = BaseServices | CurrentTicket;

/** What a command can require. */
export type CommandServices = BaseServices | CurrentCommand;

/** What a plugin's Layer can require: it is built once for the plugin, outside any call. */
export type LayerServices = PluginData | HttpClient.HttpClient;
