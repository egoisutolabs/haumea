// Owns five-character secret checks for panel and status display boundaries.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { panelView, panelList } from "../../src/admin/panel.ts";
import { pluginView } from "../../src/admin/plugins.ts";
import { configured } from "../support/plugin/redact.ts";

const secret = "abc12";
const mark = "[redacted:env:PRIVATE_ENDPOINT]";

it("redacts status labels and values before the dashboard receives them", async () => {
    const [plugin] = await configured(
        (h) =>
            h.plugin({
                status: () =>
                    Effect.succeed([{ label: secret, value: secret }]),
            }),
        secret
    );

    const view = await Effect.runPromise(pluginView(plugin!));
    expect(view.status).toEqual([{ label: mark, value: mark }]);
});

it("redacts panel headings and every block's text, and hides secret links", async () => {
    const [plugin] = await configured(
        (h) =>
            h.plugin({
                panels: [
                    {
                        id: secret,
                        title: secret,
                        render: () =>
                            Effect.sync(() => [
                                { kind: "text", text: secret },
                                {
                                    kind: "rows",
                                    rows: [{ label: secret, value: secret }],
                                },
                                {
                                    kind: "table",
                                    columns: [secret],
                                    rows: [[secret]],
                                },
                                {
                                    kind: "meter",
                                    label: secret,
                                    value: 1,
                                    max: 2,
                                },
                                {
                                    kind: "link",
                                    label: secret,
                                    href: `https://example.test/${secret}`,
                                },
                            ]),
                    },
                ],
            }),
        secret
    );

    expect(panelList(plugin!, 0)[0]).toMatchObject({ id: mark, title: mark });

    const view = await Effect.runPromise(
        panelView(plugin!, plugin!.panels![0]!)
    );

    expect(view).toEqual({
        blocks: [
            { kind: "text", text: mark },
            { kind: "rows", rows: [{ label: mark, value: mark }] },
            { kind: "table", columns: [mark], rows: [[mark]] },
            { kind: "meter", label: mark, value: 1, max: 2 },
            { kind: "text", text: `${mark} (link hidden)` },
        ],
    });
});
