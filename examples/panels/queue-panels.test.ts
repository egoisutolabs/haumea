// Owns the example's load and document contract check.
import { loadPlugin, run } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { panelView } from "../../packages/core/src/admin/panel.ts";

it("loads a pinned queue panel and serves all five display blocks", async () => {
    const plugin = await run(
        loadPlugin(new URL("./queue-panels.mjs", import.meta.url))
    );

    const panel = plugin.panels?.[0];
    expect(panel).toMatchObject({
        id: "queue",
        title: "Queue health",
        pin: true,
    });

    if (panel === undefined)
        throw new Error("The example must add its queue panel.");
    expect(await Effect.runPromise(panelView(plugin, panel))).toEqual({
        blocks: [
            { kind: "text", text: "The queue accepts work." },
            { kind: "rows", rows: [{ label: "Waiting", value: "3" }] },
            {
                kind: "table",
                columns: ["Worker", "State"],
                rows: [["worker-1", "Ready"]],
            },
            { kind: "meter", label: "Capacity", value: 3, max: 10 },
            {
                kind: "link",
                label: "Queue guide",
                href: "https://example.com/queue",
            },
        ],
    });
    expect(plugin.tools).toEqual([]);
});
