// A plugin author reads a panel and the status rows as the dashboard gets them, and learns why one is refused.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { displayProblems } from "../../src/plugins/testing/display.ts";
import { panelFault } from "../../src/plugins/panel.ts";
import {
    DisplayFault,
    loadPlugin,
    readStatus,
    renderPanel,
    type Plugin,
    run,
} from "../../src/testing.ts";

const KEY = "sk-queue-1234";

const queue: Plugin = (haumea) =>
    haumea.plugin({
        name: "queue",
        status: () =>
            Effect.sync(() => [
                { label: "Depth", value: "3" },
                { label: "Key", value: KEY },
            ]),
        panels: [
            {
                id: "health",
                title: "Queue health",
                render: () =>
                    Effect.promise(async () => [
                        { kind: "text", text: `x${"y".repeat(300)} ${KEY}` },
                        { kind: "meter", label: "Capacity", value: 3, max: 10 },
                        { kind: "frame", html: "<p>chart</p>" },
                    ]),
            },
        ],
    });

it("renders a panel as the dashboard gets it: checked, cut to 200 characters, and with the frame's whole document", async () => {
    const plugin = await run(loadPlugin(queue));
    const blocks = await run(renderPanel(plugin, "health"));

    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toEqual({ kind: "text", text: `x${"y".repeat(199)}` });
    expect(blocks[1]).toEqual({
        kind: "meter",
        label: "Capacity",
        value: 3,
        max: 10,
    });
    expect(blocks[2]).toMatchObject({
        kind: "frame",
        html: expect.stringMatching(
            /^<!DOCTYPE html>.*Content-Security-Policy.*<p>chart<\/p>$/
        ),
    });
});

it("redacts the plugin's secrets in a panel and in the status rows", async () => {
    const plugin = await run(
        loadPlugin(
            (haumea) =>
                haumea.plugin({
                    name: "queue",
                    status: () =>
                        Effect.succeed([
                            { label: "Key", value: `uses ${KEY}` },
                        ]),
                    panels: [
                        {
                            id: "key",
                            title: "Key",
                            render: () =>
                                Effect.succeed([
                                    { kind: "text", text: `uses ${KEY}` },
                                ]),
                        },
                    ],
                }),
            { secrets: { QUEUE_KEY: KEY } }
        )
    );

    expect(await run(renderPanel(plugin, "key"))).toEqual([
        { kind: "text", text: "uses [redacted:env:QUEUE_KEY]" },
    ]);
    expect(await run(readStatus(plugin))).toEqual([
        { label: "Key", value: "uses [redacted:env:QUEUE_KEY]" },
    ]);
});

/** A plugin in JavaScript can succeed with what the types forbid: a document, and optionally status rows. */
const wrong = (
    render: () => object,
    status: () => object = () => []
): Plugin => {
    // SAFETY: this models untyped plugin code at the public boundary.
    const parts = {
        name: "m",
        status: () => Effect.sync(status),
        panels: [{ id: "p", title: "P", render: () => Effect.sync(render) }],
    } as never;

    return (haumea) => haumea.plugin(parts);
};

it.each([
    [
        [{ kind: "chart", text: "x" }],
        'block [0] has the kind "chart", which does not exist. Use text, rows, table, meter, link or frame',
    ],
    [
        [
            { kind: "text", text: "fine" },
            { kind: "meter", label: "a", value: "5", max: 10 },
        ],
        'block [1] (meter): expected number at ["value"]',
    ],
    [
        [{ kind: "text", text: "a", colour: "red" }],
        'block [0] (text): the field ["colour"] does not exist',
    ],
    [
        [{ kind: "rows", rows: [{ label: "a" }] }],
        'block [0] (rows): the field ["rows"][0]["value"] is missing',
    ],
    [{ kind: "text", text: "x" }, "render must answer a list of blocks"],
    [
        Array.from({ length: 13 }, () => ({ kind: "text", text: "x" })),
        "a panel has at most 12 blocks, and render answered 13",
    ],
])(
    "refuses an invalid document %j with the place of the fault",
    async (document, fault) => {
        const plugin = await run(loadPlugin(wrong(() => document)));
        const rendered = run(renderPanel(plugin, "p"));

        await expect(rendered).rejects.toBeInstanceOf(DisplayFault);
        await expect(rendered).rejects.toMatchObject({
            invalid: true,
            message: expect.stringContaining(
                `The panel "p" of the plugin m is not valid: ${fault}`
            ),
        });
        // No schema dump and no library error name reach the author.
        await expect(rendered).rejects.not.toThrow(
            /SchemaError|readonly "kind"/
        );
    }
);

it("tells a render that failed from a document that is wrong, and names a missing panel", async () => {
    const plugin = await run(
        loadPlugin(
            wrong(() => {
                throw new Error("the queue service is down");
            })
        )
    );

    await expect(run(renderPanel(plugin, "p"))).rejects.toMatchObject({
        invalid: false,
        message:
            'The panel "p" of the plugin m could not render: Error: the queue service is down',
    });
    await expect(run(renderPanel(plugin, "q"))).rejects.toThrow(
        "Plugin m has no panel q. Its panels: p."
    );
});

it("gives a panel that does not answer the deadline of the caller", async () => {
    const plugin = await run(
        loadPlugin((haumea) =>
            haumea.plugin({
                name: "m",
                panels: [{ id: "p", title: "P", render: () => Effect.never }],
            })
        )
    );

    await expect(run(renderPanel(plugin, "p", 0.05))).rejects.toMatchObject({
        invalid: false,
        message: expect.stringContaining("Deadline passed after 0.05 seconds"),
    });
});

it("reads status rows cut to twelve, answers none without a status, and refuses rows that are not texts", async () => {
    const many = await run(
        loadPlugin((haumea) =>
            haumea.plugin({
                name: "many",
                status: () =>
                    Effect.sync(() =>
                        Array.from({ length: 20 }, (_, index) => ({
                            label: `row ${index}`,
                            value: "ok",
                        }))
                    ),
            })
        )
    );

    expect(await run(readStatus(many))).toHaveLength(12);
    expect(
        await run(
            readStatus(await run(loadPlugin((h) => h.plugin({ name: "none" }))))
        )
    ).toEqual([]);

    const bad = await run(
        loadPlugin(
            wrong(
                () => [],
                () => [{ label: "Depth", value: 3 }]
            )
        )
    );

    await expect(run(readStatus(bad))).rejects.toMatchObject({
        invalid: true,
        message: expect.stringContaining(
            "The status of the plugin m is not valid: status must answer a list of rows"
        ),
    });
});

it("lists for `plugin check` what the dashboard would show as failed: an invalid answer, and a render that failed", async () => {
    expect(await run(displayProblems(await run(loadPlugin(queue))))).toEqual(
        []
    );

    // SAFETY: this models untyped plugin code at the public boundary.
    const parts = {
        name: "m",
        status: () =>
            Effect.sync(() => {
                throw new Error("no service here");
            }),
        panels: [
            { id: "good", title: "G", render: () => Effect.sync(() => []) },
            {
                id: "bad",
                title: "B",
                render: () => Effect.sync(() => [{ kind: "chart" }]),
            },
        ],
    } as never;

    const plugin = await run(loadPlugin((haumea) => haumea.plugin(parts)));

    expect(await run(displayProblems(plugin, 1))).toEqual([
        {
            part: "panel bad",
            invalid: true,
            why: expect.stringContaining('the kind "chart"'),
        },
        {
            part: "status",
            invalid: false,
            why: "The status of the plugin m could not render: Error: no service here",
        },
    ]);
});

it("finds no fault in a valid document", () => {
    expect(
        panelFault([
            { kind: "text", text: "Ready." },
            { kind: "link", label: "Guide", href: "https://example.com" },
        ])
    ).toBeUndefined();
});
