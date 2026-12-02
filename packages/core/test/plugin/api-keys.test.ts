// The object a plugin is called with, and its TypeScript type, hold the same entries: every name the list below
// has, and no other. An entry that is added to one and not to the other, or that is lost when a block of the
// object is replaced, fails here. Each entry has a row in the API table of docs/014-plugin-reference.md.
import { expect, expectTypeOf, it } from "vitest";
import { API, type Api } from "../../src/plugins/api.ts";

const ENTRIES = [
    "apiVersion",
    "plugin",
    "configure",
    "tool",
    "hooks",
    "command",
    "model",
    "source",
    "defineSource",
    "Settings",
    "ToolCall",
    "CurrentTicket",
    "CurrentCommand",
    "PluginData",
    "PluginDataError",
    "ToolCallDenied",
    "ConfirmationRequired",
    "args",
    "anySettings",
    "hmac",
    "sharedSecret",
    "Inbox",
    "http",
    "bodyLimited",
    "routePath",
    "sameSecret",
    "ChannelError",
    "webhookRoutes",
    "UnusableEvent",
    "adapters",
    "Schema",
    "Effect",
    "Layer",
] as const;

it("gives a plugin every entry of the API, and nothing that the type does not name", () => {
    expect(Object.keys(API).sort()).toEqual([...ENTRIES].sort());
});

it("has no entry that is undefined, and the grouped entries hold their parts", () => {
    for (const name of ENTRIES) expect(API[name], name).toBeDefined();

    expect(Object.keys(API.http).sort()).toEqual([
        "HttpRouter",
        "HttpServerRequest",
        "HttpServerResponse",
    ]);
    expect(Object.keys(API.adapters)).toEqual(["anthropicMessages"]);
});

it("names exactly these entries in the type `Api`", () => {
    // A key of the type that the list lacks, or a name of the list that the type lacks, does not compile.
    expectTypeOf<keyof Api>().toEqualTypeOf<(typeof ENTRIES)[number]>();
});
