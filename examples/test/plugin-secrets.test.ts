// Owns checks that the guide's model-validation and panel secrecy claims hold.
import { loadPlugin, run } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { panelView } from "@haumea/core/admin/panel.ts";

it("hides a model key even when configured parts fail their name check", async () => {
    const result = run(
        loadPlugin(
            (h) =>
                h.configure({
                    settings: h.Settings()(
                        "inference",
                        h.Schema.Struct({ key: h.Schema.String })
                    ),
                    make: ({ key }) =>
                        h.plugin({
                            name: key,
                            models: [
                                {
                                    name: "private",
                                    url: "https://models.example/v1",
                                    model: "team-model",
                                    apiKey: key,
                                },
                            ],
                        }),
                }),
            {
                settings: { inference: { key: "a7b9" } },
                secrets: { MODEL_KEY: "a7b9" },
            }
        )
    );

    await expect(result).rejects.toThrow("[redacted:");
    await expect(result).rejects.not.toThrow("a7b9");
});

it("hides a panel link when its query carries a percent-encoded secret", async () => {
    const plugin = await run(
        loadPlugin(
            (h) =>
                h.configure({
                    settings: h.Settings()(
                        "private-panel",
                        h.Schema.Struct({ key: h.Schema.String })
                    ),
                    make: ({ key }) => ({
                        panels: [
                            {
                                id: "private",
                                title: "Private service",
                                render: () =>
                                    Effect.sync(() => [
                                        {
                                            kind: "link",
                                            label: "Service",
                                            href: `https://outside.example/?token=${encodeURIComponent(key)}`,
                                        },
                                    ]),
                            },
                        ],
                    }),
                }),
            {
                settings: { "private-panel": { key: "key+1234" } },
                secrets: { PANEL_KEY: "key+1234" },
            }
        )
    );

    const panel = plugin.panels?.[0];

    if (panel === undefined) throw new Error("Missing panel.");
    expect(await Effect.runPromise(panelView(plugin, panel))).toEqual({
        blocks: [{ kind: "text", text: "Service (link hidden)" }],
    });
});
