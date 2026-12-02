// Owns checks of a frame block's `data`: the view names it may hold, and what the dashboard gets of it.
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { panelView } from "../src/admin/panel.ts";
import { API } from "../src/plugins/api.ts";
import { loadedPlugin } from "../src/plugins/loaded.ts";
import { PanelDocument, type PluginPanel } from "../src/plugins/panel.ts";

const decode = Schema.decodeUnknownSync(PanelDocument, {
    onExcessProperty: "error",
});

const frame = { kind: "frame", html: "<p>Chart</p>" };

const view = (render: PluginPanel["render"]) => {
    const panel = { id: "chart", title: "Chart", render };

    return Effect.runPromise(
        panelView(loadedPlugin("chart", API.plugin({ panels: [panel] })), panel)
    );
};

it("accepts the three dashboard views a frame can read, and a frame that reads none", () => {
    expect(
        decode([
            frame,
            { ...frame, data: [] },
            { ...frame, data: ["tickets"] },
            { ...frame, data: ["overview", "tickets", "health"] },
        ])
    ).toHaveLength(4);
});

it.each(["policy", "ticket", "activity", 7])(
    "refuses the unknown view %s, and names its place and the views there are",
    (name) => {
        const bad = [frame, { ...frame, data: ["tickets", name] }];

        expect(() => decode(bad)).toThrow(/\[1\]\["data"\]\[1\]/);
        expect(() => decode(bad)).toThrow('"overview" | "tickets" | "health"');
    }
);

it("refuses data that is no list of names, and a list longer than the three views", () => {
    for (const data of [
        "tickets",
        { tickets: true },
        ["overview", "tickets", "health", "tickets"],
    ])
        expect(() => decode([{ ...frame, data }])).toThrow();
    // Only a frame reads the dashboard: no other block has the field.
    expect(() =>
        decode([{ kind: "text", text: "Hi", data: ["tickets"] }])
    ).toThrow();
});

it("gives the dashboard the view names with the frame's address, and no values", async () => {
    expect(
        await view(() =>
            Effect.succeed([
                { ...frame, kind: "frame", data: ["tickets", "health"] },
                { ...frame, kind: "frame" },
            ])
        )
    ).toEqual({
        blocks: [
            {
                kind: "frame",
                path: expect.stringContaining("/api/plugin-frame?"),
                height: 320,
                data: ["tickets", "health"],
            },
            {
                kind: "frame",
                path: expect.stringContaining("/api/plugin-frame?"),
                height: 320,
            },
        ],
    });
});

it("shows `Panel failed.` for a frame that names an unknown view", async () => {
    expect(
        await view(() =>
            Effect.succeed([
                // SAFETY: a plugin in JavaScript can answer a name the type refuses; the host must check it.
                { ...frame, kind: "frame", data: ["policy" as "tickets"] },
            ])
        )
    ).toEqual({ error: "Panel failed." });
});
