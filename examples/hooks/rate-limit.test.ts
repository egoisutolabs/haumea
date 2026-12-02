// Check the limit at its edge, that each Ticket and tool has its own count, and that an ended Ticket is forgotten.
import {
    type LoadedPlugin,
    type ToolCallInput,
    checkToolCall,
    loadPlugin,
    notifyActivity,
    run,
} from "@haumea/core/testing";
import { expect, it } from "vitest";

/** The refusal of the hooks as the agent reads it, or nothing when no hook refuses. */
const refusal = async (
    plugin: LoadedPlugin,
    event: ToolCallInput
): Promise<string | undefined> => {
    const verdict = await run(checkToolCall(plugin, event));

    return verdict !== undefined && "deny" in verdict
        ? verdict.deny
        : undefined;
};

const file = new URL("./rate-limit.mjs", import.meta.url);

const load = (limit: number) =>
    run(loadPlugin(file, { settings: { "rate-limit": { limit } } }));

const call = (ticket: string, tool: string) =>
    ({
        ticket: { id: ticket, title: "Find the slow query" },
        call: { id: "call", tool, args: {} },
        tier: "read",
    }) as const;

it("refuses the call after the limit, for that tool in that Ticket only", async () => {
    const plugin = await load(2);

    expect(await refusal(plugin, call("t-1", "logs_search"))).toBe(undefined);
    expect(await refusal(plugin, call("t-1", "logs_search"))).toBe(undefined);
    expect(await refusal(plugin, call("t-1", "logs_search"))).toContain(
        "logs_search reached its limit of 2 calls in this Ticket."
    );
    // A refused call does not count, and the refusal stays.
    expect(await refusal(plugin, call("t-1", "logs_search"))).toContain(
        "limit of 2"
    );
    expect(await refusal(plugin, call("t-1", "db_read"))).toBeUndefined();
    expect(await refusal(plugin, call("t-2", "logs_search"))).toBeUndefined();
});

it("forgets a Ticket when it ends", async () => {
    const plugin = await load(1);
    const ended = { at: 1, state: "done", title: "Done", text: "" };

    await refusal(plugin, call("t-1", "logs_search"));
    await refusal(plugin, call("t-2", "logs_search"));
    await run(
        notifyActivity(plugin, {
            ...ended,
            id: "t-1:ended",
            kind: "ended",
            ticketId: "t-1",
        })
    );
    expect(await refusal(plugin, call("t-1", "logs_search"))).toBeUndefined();
    expect(await refusal(plugin, call("t-2", "logs_search"))).toContain(
        "limit of 1"
    );
});

it("refuses a limit that is no positive whole number", async () => {
    await expect(load(0)).rejects.toThrow("limit");
    await expect(load(1.5)).rejects.toThrow("limit");
});
