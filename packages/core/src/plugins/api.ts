// What a plugin gets from haumea. A plugin is a module whose default export is a function of this object that
// answers the Source kinds it adds. It imports nothing from haumea, so it needs no package next to it, and it works
// with the same Effect as the host.
import { Effect, Layer, Schema } from "effect";
import { defineSource, type SourceKind } from "../sources/kind.ts";
import { anySettings, simpleSource } from "./simple-source.ts";

export type {
    PluginEvent,
    PluginMessage,
    SimpleSource,
} from "./simple-source.ts";

export type { SourceKind } from "../sources/kind.ts";

/** The object a plugin is called with. */
export const API = {
    /** A Source kind from plain functions: `receive` a webhook's body, `send` a message. */
    source: simpleSource,
    anySettings,
    /** A Source kind with the full contract: its own routes, a socket or a poll loop, and a sender. */
    defineSource,
    Schema,
    Effect,
    Layer,
} as const;

export type Api = typeof API;

/** A plugin: the default export of its module. */
export type Plugin = (
    haumea: Api
) =>
    | SourceKind
    | ReadonlyArray<SourceKind>
    | Promise<SourceKind | ReadonlyArray<SourceKind>>;
