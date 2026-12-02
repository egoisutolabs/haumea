// Owns the intersection of helper patterns and session tools, including host exclusions.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { helperTools } from "../../src/executor/delegate.ts";
import { API } from "../../src/plugins/api.ts";
import { pluginTool } from "../../src/plugins/tool.ts";

const tools = new Map(
    [
        "status_read",
        "status.x",
        "statusZx",
        "inventory_read",
        "haumea_delegate",
    ].map((name) => [
        name,
        pluginTool({
            name,
            description: "Example tool.",
            parameters: API.Schema.Struct({}),
            run: () => Effect.succeed("ok"),
        }),
    ])
);

const host = new Set(["haumea_delegate"]);

const kind = {
    name: "reader",
    description: "Read status.",
    prompt: "Read status.",
};

it("uses Policy glob syntax and cannot add absent tools or host tools", () => {
    const selected = helperTools(tools, host, {
        ...kind,
        tools: ["status.*", "missing_*", "haumea_*"],
    });

    expect(selected.map((tool) => tool.name)).toEqual(["status.x"]);
    expect(
        helperTools(tools, host, { ...kind, tools: ["*"] }).map(
            (tool) => tool.name
        )
    ).toEqual(["status_read", "status.x", "statusZx", "inventory_read"]);
});

it("treats an empty list as no tools and omission as the non-host session tools", () => {
    expect(helperTools(tools, host, { ...kind, tools: [] })).toEqual([]);
    expect(helperTools(tools, host, kind)).toEqual(helperTools(tools, host));
    expect(helperTools(tools, host, kind)).toHaveLength(4);
});
