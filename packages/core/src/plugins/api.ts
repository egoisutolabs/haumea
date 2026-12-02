// What a plugin gets from haumea. A plugin is a module whose default export is a function of this object that
// answers what it adds: `haumea.plugin({ ... })` with tools, hooks, commands and the rest, or Source kinds alone.
// The rule of the whole object: data stays data, and every function a plugin gives to haumea returns an Effect.
// A plugin's file can take everything from this object, so it needs no package next to it, and it works with the
// same Effect as the host.
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ChannelError } from "../core/ports.ts";
import { bodyLimited } from "../sources/body.ts";
import { Inbox } from "../sources/inbox.ts";
import { routePath } from "../sources/kind.ts";
import { declareFullSource } from "./declared/source.ts";
import {
    sameSecret,
    UnusableEvent,
    webhookRoutes,
} from "../sources/secret-route.ts";
import { args } from "./args.ts";
import { PLUGIN_API_VERSION, type PluginAnswer } from "./contribution.ts";
import {
    ConfirmationRequired,
    declareCommand,
    declareHooks,
    declareModel,
    declareSource,
    ToolCallDenied,
} from "./declared/parts.ts";
import { declareConfigured, declarePlugin } from "./declared/plugin.ts";
import {
    CurrentCommand,
    CurrentTicket,
    PluginData,
    PluginDataError,
    Settings,
    ToolCall,
} from "./declared/services.ts";
import { declareTool } from "./declared/tool.ts";
import { anthropicMessages } from "./models/formats/anthropic-messages.ts";
import type { ConfiguredPlugin } from "./settings.ts";
import { anySettings, hmac, sharedSecret } from "./simple-source.ts";

export type { SourceKind } from "../sources/kind.ts";

/** The version of the object a plugin gets. It changes when a part of the object is removed or means another thing. */
export { PLUGIN_API_VERSION } from "./contribution.ts";

/** Every part of the object a plugin is called with. */
const PARTS = {
    apiVersion: PLUGIN_API_VERSION,
    /** The parts of a plugin: a Layer, a scoped start, and parts whose functions return Effects. */
    plugin: declarePlugin,
    /** The same with settings: a settings class in place of a name, decoded before any part is built. */
    configure: declareConfigured,
    /** A tool for the agents. The Policy's tool rules decide each call. */
    tool: declareTool,
    /** Hooks: a check before a tool call, and notices after a call and of the host's activity. */
    hooks: declareHooks,
    /** A command of the `haumea` command line. */
    command: declareCommand,
    /** A custom model whose `generate` returns an Effect of the answer or a Stream of its pieces. */
    model: declareModel,
    /** A Source kind in the simple form: `verify` and `receive` a request, `poll` a provider, `send` a message. */
    source: declareSource,
    /**
     * A Source kind with the full contract: its own routes, a socket or a loop of its own, and a sender. Its parts
     * run confined, as every part of a plugin does (`declared/source.ts`).
     */
    defineSource: declareFullSource,
    /** Declare a plugin's settings as a service class. */
    Settings,
    // The services haumea hands to a part, and the two refusals of a `toolCall` hook.
    ToolCall,
    CurrentTicket,
    CurrentCommand,
    PluginData,
    PluginDataError,
    ToolCallDenied,
    ConfirmationRequired,
    /** The arguments of a tool, or the settings of a plugin, in the short form. The answer is a Schema. */
    args,
    anySettings,
    /** A `verify` for a provider that signs its requests: an HMAC over the body, with a replay window. */
    hmac,
    /** A `verify` for a sender that puts a shared secret in a header of its own name. */
    sharedSecret,
    // What a full Source is built with, so that a plugin file needs no import for it.
    /** Where a route or an intake puts Triggers and reports a Thread that closed or came back. */
    Inbox,
    /** The HTTP modules of Effect that a route uses: the router, the request and the response. */
    http: Object.freeze({ HttpRouter, HttpServerRequest, HttpServerResponse }),
    /** A route handler with the body size limit. */
    bodyLimited,
    /** A path with one leading slash. */
    routePath,
    /** Compare two secrets in constant time. */
    sameSecret,
    /** The failure of a sender: `new haumea.ChannelError({ channel, message })`. */
    ChannelError,
    /** The route of a webhook with a shared secret in a header, from a function that makes the Trigger. */
    webhookRoutes,
    /** What the mapper of `webhookRoutes` answers for a body it cannot use: the sender gets 422. */
    UnusableEvent,
    /** A custom model's `generate` for a known wire format, from an address, a key and a model name. */
    adapters: Object.freeze({ anthropicMessages }),
    Schema,
    Effect,
    Layer,
} as const;

/** The object a plugin is called with. */
export type Api = typeof PARTS;

/** A name of the object that haumea had until 2026-12-01, with what takes its place. */
const REMOVED = {
    effect: "`haumea.effect` is gone: its constructors are the only ones now. Write `haumea.plugin`, `haumea.tool`, `haumea.hooks`, `haumea.command`, `haumea.model`, `haumea.source` and `haumea.configure`.",
    store: "`haumea.store` is gone: a plugin's stores are the service PluginData. In a part, write `const data = yield* haumea.PluginData`, then `data.store(name).get(key)`: each method returns an Effect.",
    dataDir:
        "`haumea.dataDir` is gone: a plugin's data directory is the service PluginData. In a part, write `const dir = yield* (yield* haumea.PluginData).dir`.",
};

/**
 * The object a plugin is called with. A read of a name that was removed throws the sentence that says what to
 * write, so a plugin written for the old object stops at its load with that sentence, and not with "is not a
 * function". Every plugin gets this one object, so it is frozen: a plugin cannot put a constructor of its own in
 * the place of one that the next plugin calls.
 */
export const API: Api = Object.freeze(
    Object.defineProperties(
        { ...PARTS },
        Object.fromEntries(
            Object.entries(REMOVED).map(([name, sentence]) => [
                name,
                {
                    get: () => {
                        throw new TypeError(sentence);
                    },
                },
            ])
        )
    )
);

/**
 * A plugin: the default export of its module. It declares the plugin, so it answers the parts themselves, at
 * once: not a promise and not an Effect of them.
 */
export type Plugin = (haumea: Api) => PluginAnswer | ConfiguredPlugin;

export type { PluginAnswer } from "./contribution.ts";
