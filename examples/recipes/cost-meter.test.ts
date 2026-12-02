// Check the counts a panel shows after calls ran, and that it is a valid panel before the first call.
import { Effect } from "effect";
import { loadPlugin, run } from "@haumea/core/testing";
import { expect, it } from "vitest";

it("counts the calls that ran by tool and meters the failed ones", async () => {
    const plugin = await run(
        loadPlugin(new URL("./cost-meter.mjs", import.meta.url))
    );

    const panel = plugin.panels?.[0];

    const ran = (tool: string, isError = false) =>
        Effect.runPromise(
            plugin.hooks[0]?.toolResult?.({
                ticket: {
                    id: "ticket-1",
                    title: "Repair checkout",
                    source: "chat",
                },
                call: { id: "call", tool, args: {} },
                tier: "read",
                purpose: "call",
                result: { text: "", isError },
            }) ?? Effect.void
        );

    expect(panel).toMatchObject({
        id: "calls",
        title: "Tool calls",
        pin: true,
    });
    expect(
        await Effect.runPromise(panel?.render() ?? Effect.succeed([]))
    ).toEqual([
        { kind: "text", text: "0 calls since the start." },
        { kind: "rows", rows: [] },
        { kind: "meter", label: "Failed calls", value: 0, max: 1 },
    ]);

    await ran("status_read");
    await ran("logs_search");
    await ran("logs_search", true);
    await ran("logs_search");

    expect(
        await Effect.runPromise(panel?.render() ?? Effect.succeed([]))
    ).toEqual([
        { kind: "text", text: "4 calls since the start." },
        {
            kind: "rows",
            rows: [
                { label: "logs_search", value: "3" },
                { label: "status_read", value: "1" },
            ],
        },
        { kind: "meter", label: "Failed calls", value: 1, max: 4 },
    ]);
    // A panel only shows: the plugin adds no tool and no refusal.
    expect(plugin.tools).toEqual([]);
    expect(plugin.hooks[0]?.toolCall).toBeUndefined();
});

it("shows only the ten busiest tools", async () => {
    const plugin = await run(
        loadPlugin(new URL("./cost-meter.mjs", import.meta.url))
    );

    for (let index = 0; index < 12; index += 1)
        await Effect.runPromise(
            plugin.hooks[0]?.toolResult?.({
                ticket: {
                    id: "ticket-1",
                    title: "Repair checkout",
                    source: "chat",
                },
                call: { id: "call", tool: `tool_${index}`, args: {} },
                tier: "read",
                purpose: "call",
                result: { text: "", isError: false },
            }) ?? Effect.void
        );

    expect(
        await Effect.runPromise(
            plugin.panels?.[0]?.render() ?? Effect.succeed([])
        )
    ).toMatchObject([
        { text: "12 calls since the start." },
        { rows: { length: 10 } },
        { value: 0, max: 12 },
    ]);
});
