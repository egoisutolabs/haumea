// Owns the frame example's load, its address for the dashboard and its document under the host's policy.
import { loadPlugin, run } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { frameView, panelView } from "../../packages/core/src/admin/panel.ts";

it("gives the dashboard a frame address and serves a chart document behind the host's policy", async () => {
    const plugin = await run(
        loadPlugin(new URL("./frame-chart.mjs", import.meta.url))
    );

    const panel = plugin.panels?.[0];

    if (panel === undefined)
        throw new Error("The example must add its chart panel.");

    expect(await Effect.runPromise(panelView(plugin, panel))).toEqual({
        blocks: [
            { kind: "text", text: "The last five hours." },
            {
                kind: "frame",
                path: expect.stringMatching(
                    /^\/api\/plugin-frame\?plugin=0&panel=0&block=1&v=[0-9a-f]{16}$/
                ),
                height: 220,
            },
        ],
    });

    const document = await Effect.runPromise(frameView(plugin, panel, 1));
    expect(document).toMatch(
        /^<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:"><title>Waiting work<\/title>/
    );
    // The numbers reach the frame as text in its script. The script loads nothing and calls nobody.
    expect(document).toContain('{"label":"12h","waiting":9}');
    expect(document).toContain("createElementNS");
    expect(document).not.toMatch(/fetch\(|XMLHttpRequest|postMessage|src=/);
    expect(
        await Effect.runPromise(frameView(plugin, panel, 0))
    ).toBeUndefined();
    expect(plugin.tools).toEqual([]);
});
