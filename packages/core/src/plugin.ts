// What a plugin builds on: the one entry of `@haumea/core` that a plugin package imports. The parts of the
// runtime behind it (the Engine, the state, the agents) are not a plugin's concern, and can change without one.
//
// A plugin is written in one form: its default export takes the object `haumea` (the export `API` here, with the
// type `Api`) and answers `haumea.plugin({ ... })`. The constructors are on that object. This entry has what a
// module needs at its top level: the services a part yields, the settings class, the refusals of a hook, the
// full Source contract, and the types.
export { approvalFromText } from "./core/approvals.ts";

export { ActorRef, ChannelRef } from "./core/models/refs.ts";

export { Signal, Trigger } from "./core/models/trigger.ts";

export { ChannelError, type OutboundMessage } from "./core/ports.ts";

export {
    API,
    PLUGIN_API_VERSION,
    type Api,
    type Plugin,
    type PluginAnswer,
} from "./plugins/api.ts";

/** The services haumea hands to a part, the settings class of a plugin, and the two refusals of a hook. */
export {
    CurrentCommand,
    CurrentTicket,
    PluginData,
    PluginDataError,
    Settings,
    ToolCall,
    type BaseServices,
    type CommandServices,
    type LayerServices,
    type PluginStore,
    type SettingsClass,
    type TicketServices,
    type ToolServices,
} from "./plugins/declared/services.ts";

export {
    ConfirmationRequired,
    ToolCallDenied,
    type CommandDefinition,
    type DeclaredCommand,
    type DeclaredHooks,
    type DeclaredModel,
    type DeclaredSource,
    type HooksDefinition,
    type ModelChunk,
    type ModelDefinition,
    type PollDefinition,
    type SourceDefinition,
    type SourceFields,
} from "./plugins/declared/parts.ts";

export type {
    ConfiguredParts,
    PluginParts,
} from "./plugins/declared/plugin.ts";

export type {
    DeclaredTool,
    ToolDefinition,
    ToolFailure,
} from "./plugins/declared/tool.ts";

/** What a tool answers. */
export type { PluginToolAnswer } from "./plugins/tool.ts";

/** What a command reads of the command line, as the service `CurrentCommand` holds it. */
export type { CommandContext } from "./plugins/command.ts";

/** The short form of a tool's arguments. */
export type { ArgFields, ArgOptions, ArgSpec, ArgsOf } from "./plugins/args.ts";

/** A tool's arguments as a plain JSON Schema object of the subset the host checks. */
export type { PlainJsonSchema } from "./plugins/json-schema.ts";

/** The adapter of the anthropic-messages wire format, with its two pure halves for a test of another adapter. */
export {
    anthropicMessages,
    anthropicMessagesAnswer,
    anthropicMessagesBody,
    type AnthropicMessagesOptions,
} from "./plugins/models/formats/anthropic-messages.ts";

/** The Ticket's facts that a tool, a hook and a note read (the service `CurrentTicket`). */
export type { TicketFacts } from "./agent/tool.ts";

/** Named models: OpenAI-compatible endpoints as data, and the request and response of a custom model. */
export type {
    EndpointModel,
    ModelMessage,
    ModelRequest,
    ModelResponse,
    ModelTool,
    ModelToolCall,
    ModelToolResult,
} from "./plugins/models.ts";

/** Named helper instructions and optional tool limits. */
export type { PluginAgent } from "./plugins/agent.ts";

/** A row of a plugin's status, and what a plugin's default export answers. */
export type { Contribution, PluginStatusRow } from "./plugins/contribution.ts";

/** One loaded plugin, as the host holds it. */
export type { LoadedPlugin } from "./plugins/loaded.ts";

export type {
    Confirmation,
    Denial,
    ToolCallEvent,
    ToolResultEvent,
} from "./plugins/hooks.ts";

export type { ActivityEntry } from "./admin/activity.ts";

/** Named instruction documents that grant no authority. */
export type { PluginSkill } from "./plugins/skills.ts";

export {
    anySettings,
    hmac,
    sharedSecret,
    signatureMatches,
    type HmacOptions,
    type PluginApproval,
    type PluginClosed,
    type PluginEvent,
    type PluginMessage,
    type PluginReopened,
    type PluginRequest,
    type PluginRespond,
    type PollTurn,
    type ReceiveAnswer,
    type SendRefusal,
    type Signature,
    type SourceRoute,
    type SourceRows,
    type Verdict,
} from "./plugins/simple-source.ts";

export { bodyLimited, MAX_BODY_BYTES } from "./sources/body.ts";

export { collectingInbox, Inbox, type ThreadClose } from "./sources/inbox.ts";

/** What a route tells a sender whose request did nothing: the same sentences for every kind. */
export {
    notJson,
    REFUSALS,
    refusal,
    tooLarge,
    unreadBody,
    wrongSecret,
} from "./sources/refusal.ts";

/** A Source kind of the full contract, confined as every part of a plugin is (`plugins/declared/source.ts`). */
export { declareFullSource as defineSource } from "./plugins/declared/source.ts";

export {
    listensToAll,
    routePath,
    SourceError,
    type LoadedSource,
    type ScopeView,
    type Sender,
    type SourceInstance,
    type SourceKind,
    type SourceParts,
} from "./sources/kind.ts";

export {
    bodyId,
    sameSecret,
    UnusableEvent,
    webhookRoutes,
} from "./sources/secret-route.ts";

export { fill, lookup } from "./sources/template.ts";

/** Display-only panel contracts, with the five block kinds and the bounded document a panel answers. */
export type { PanelBlock, PanelDocument } from "./plugins/panel.ts";

/** A plugin with settings as the loader holds it, and the settings entries of a config. */
export type { ConfiguredPlugin, PluginSettings } from "./plugins/settings.ts";
