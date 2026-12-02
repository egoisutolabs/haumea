// Owns load-time checks and public listings for named helper agents.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { pluginView } from "../../src/admin/plugins.ts";
import { definePlugin } from "../../src/plugins/contribution.ts";
import { loadedPlugin, partsLine } from "../../src/plugins/loaded.ts";
import { loadPlugins } from "../../src/plugins/load.ts";
import { loadPlugin, run } from "../../src/testing.ts";

const agent = {
    name: "status-reader",
    description: "Read status.",
    prompt: "Read the status.",
};

it("loads an 8000 character prompt and lists agent names in text and dashboard views", async () => {
    const plugin = await run(
        loadPlugin((api) =>
            api.plugin({
                agents: [
                    { ...agent, prompt: "a".repeat(8000), tools: ["status_*"] },
                ],
            })
        )
    );

    expect(plugin.agents).toHaveLength(1);
    expect(partsLine(plugin)).toContain("agents status-reader");
    expect(await Effect.runPromise(pluginView(plugin))).toMatchObject({
        agents: ["status-reader"],
    });
});

it.each([
    "",
    "Status",
    "with_space",
    "with space",
    "with.dot",
    "é",
    "reader\n",
    "reader\r\n",
])("refuses invalid helper name %j at load", async (name) => {
    await expect(
        run(loadPlugin((api) => api.plugin({ agents: [{ ...agent, name }] })))
    ).rejects.toThrow("name");
});

it("refuses long prompts, malformed patterns and unknown helper fields", () => {
    const invalid = [
        { ...agent, prompt: "a".repeat(8001) },
        { ...agent, tools: [42] },
        { ...agent, prompt: undefined },
        { ...agent, permission: "auto" },
    ];

    for (const entry of invalid) {
        // SAFETY: malformed JavaScript plugin parts deliberately exercise runtime validation.
        const parts = { agents: [entry] } as Parameters<typeof definePlugin>[0];
        expect(() => loadedPlugin("bad", definePlugin(parts))).toThrow(
            "agents"
        );
    }
});

it("refuses duplicate helper names within and across plugins", async () => {
    await expect(
        run(loadPlugin((api) => api.plugin({ agents: [agent, agent] })))
    ).rejects.toThrow("already");
    await expect(
        Effect.runPromise(
            loadPlugins({
                files: [],
                bundled: [
                    {
                        name: "first",
                        plugin: (api) => api.plugin({ agents: [agent] }),
                    },
                    {
                        name: "second",
                        plugin: (api) => api.plugin({ agents: [agent] }),
                    },
                ],
            })
        )
    ).rejects.toThrow('second adds the agent "status-reader"');
});
