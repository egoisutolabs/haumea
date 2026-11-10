// What a Source plugin builds on: the one entry of `@haumea/core` that a plugin package imports. The parts of the
// runtime behind it (the Engine, the state, the agents) are not a plugin's concern, and can change without one.
export { approvalFromText } from "./core/approvals.ts";

export { ActorRef, ChannelRef } from "./core/models/refs.ts";

export { Signal, Trigger } from "./core/models/trigger.ts";

export { ChannelError, type OutboundMessage } from "./core/ports.ts";

export { API, type Api, type Plugin } from "./plugins/api.ts";

export {
    anySettings,
    simpleSource,
    type PluginEvent,
    type PluginMessage,
    type SimpleSource,
} from "./plugins/simple-source.ts";

export { bodyLimited, MAX_BODY_BYTES } from "./sources/body.ts";

export { collectingInbox, Inbox, type ThreadClose } from "./sources/inbox.ts";

export {
    defineSource,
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

export { bodyId, sameSecret, webhookRoutes } from "./sources/secret-route.ts";

export { fill, lookup } from "./sources/template.ts";
