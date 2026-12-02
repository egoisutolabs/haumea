// The types of the attacking plugins of `attacks.mjs`, for the test that loads them. The plugins themselves are
// JavaScript and unchecked, as a plugin file of a home is.
import type { Effect, Exit, Fiber } from "effect";
import type { Plugin } from "../../../src/plugins/api.ts";

export declare const changes: ReadonlyArray<readonly [string, Plugin]>;
export declare const reflected: Array<boolean>;
export declare const quiet: Plugin;
export declare const shifty: Plugin;
export declare const proxyAnswered: Plugin;
export declare const proxyTool: Plugin;
export declare const proxyGiven: Plugin;
export declare const pollute: () => void;
export declare const clean: () => void;
export declare const polluted: Plugin;
export declare const forgeries: ReadonlyArray<readonly [Plugin, string]>;
export declare const forgedKind: Plugin;
export declare const kept: Map<string, Fiber.Fiber<void, never>>;
export declare const causes: Array<Exit.Exit<void, never>>;
export declare const replay: Effect.Effect<void>;
export declare const keeper: Plugin;
export declare const holders: <Value>(value: Value) => ReadonlyArray<string>;
export declare const finalizer: Plugin;
export declare const escape: Plugin;
