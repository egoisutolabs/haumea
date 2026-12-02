// Owns the feed example's contract: the views it names, and the bars its script draws from the posted message.
import { runInNewContext } from "node:vm";
import { loadPlugin, run } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { frameView, panelView } from "../../packages/core/src/admin/panel.ts";

/** The few parts of an element that the frame's script uses. */
class Node {
    textContent = "";
    className = "";
    style = { width: "" };
    children: Node[] = [];
    append = (...nodes: Node[]) => void this.children.push(...nodes);
    replaceChildren = (...nodes: Node[]) => void (this.children = nodes);
}

/** What a test posts: the dashboard's message, or something that is not for the frame. */
type Posted =
    | string
    | { type: string; version?: 1; data: { tickets: { source: string }[] } };

/** Run the document's script as a browser would, and answer its page and its one message listener. */
const opened = (html: string) => {
    const nodes = { total: new Node(), bars: new Node() };
    const listeners: Array<(event: { data: Posted }) => void> = [];

    runInNewContext(/<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? "", {
        document: {
            getElementById: (id: "total" | "bars") => nodes[id],
            createElement: () => new Node(),
        },
        window: {
            addEventListener: (
                type: string,
                listener: (typeof listeners)[number]
            ) => type === "message" && listeners.push(listener),
        },
    });

    return {
        ...nodes,
        post: (data: Posted) => listeners[0]?.({ data }),
    };
};

const ticket = (id: string, source: string) => ({
    id,
    title: `Ticket ${id}`,
    state: "worker",
    source,
    updatedAt: "2026-12-01T09:00:00.000Z",
});

it("asks the dashboard for its Tickets and draws one bar for each Source", async () => {
    const plugin = await run(
        loadPlugin(new URL("./frame-tickets.mjs", import.meta.url))
    );

    const panel = plugin.panels?.[0];

    if (panel === undefined) throw new Error("The example must add its panel.");

    expect(await Effect.runPromise(panelView(plugin, panel))).toEqual({
        blocks: [
            {
                kind: "frame",
                path: expect.stringContaining("/api/plugin-frame?"),
                height: 180,
                data: ["tickets"],
            },
        ],
    });

    const html = (await Effect.runPromise(frameView(plugin, panel, 0))) ?? "";
    // The frame only listens: it sends no message and makes no request.
    expect(html).not.toMatch(
        /postMessage|fetch\(|XMLHttpRequest|parent\.|src=/
    );

    const frame = opened(html);
    expect(frame.total.textContent).toBe("");
    // A message of another kind is not for the frame.
    frame.post({ type: "other", data: { tickets: [ticket("x", "ops")] } });
    frame.post("haumea:data");
    expect(frame.bars.children).toEqual([]);

    frame.post({
        type: "haumea:data",
        version: 1,
        data: {
            tickets: [
                ticket("1", "pager"),
                ticket("2", "ops"),
                ticket("3", "ops"),
                ticket("4", ""),
                ticket("5", "ops"),
                ticket("6", "pager"),
            ],
        },
    });
    expect(frame.total.textContent).toBe("6 open Tickets");
    expect(
        frame.bars.children.map((row) => [
            row.children[0]?.textContent,
            row.children[1]?.style.width,
        ])
    ).toEqual([
        ["ops: 3", "100%"],
        ["pager: 2", "66.66666666666666%"],
        ["no Source: 1", "33.33333333333333%"],
    ]);

    // The next refresh replaces the bars.
    frame.post({ type: "haumea:data", version: 1, data: { tickets: [] } });
    expect(frame.total.textContent).toBe("0 open Tickets");
    expect(frame.bars.children).toEqual([]);
});
