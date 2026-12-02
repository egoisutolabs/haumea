// Check both edges of a window from settings, a window across midnight, and that reads stay free.
import {
    type LoadedPlugin,
    type ToolCallInput,
    checkToolCall,
    loadPlugin,
    run,
} from "@haumea/core/testing";
import { afterEach, expect, it, vi } from "vitest";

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

const file = new URL("./maintenance-window.mjs", import.meta.url);

const load = (startHour: number, endHour: number) =>
    run(
        loadPlugin(file, {
            settings: { "maintenance-window": { startHour, endHour } },
        })
    );

const event = (tier: ToolCallInput["tier"]): ToolCallInput => ({
    ticket: { id: "ticket-1", title: "Repair checkout" },
    call: { id: "call-1", tool: "deploy", args: {} },
    tier,
});

/** What the hook says to a write and to a read at this time. */
const at = async (time: string, startHour: number, endHour: number) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(time));
    const plugin = await load(startHour, endHour);

    expect(await refusal(plugin, event("read"))).toBeUndefined();
    expect(await refusal(plugin, event("confirm"))).toBe(
        await refusal(plugin, event("auto"))
    );

    return refusal(plugin, event("auto"));
};

afterEach(() => vi.useRealTimers());

it("refuses writes before and after the window, and never a read", async () => {
    expect(await at("2026-12-01T01:59:59Z", 2, 4)).toContain(
        "Writes run only from 2:00 to 4:00 UTC."
    );
    expect(await at("2026-12-01T02:00:00Z", 2, 4)).toBeUndefined();
    expect(await at("2026-12-01T03:59:59Z", 2, 4)).toBeUndefined();
    expect(await at("2026-12-01T04:00:00Z", 2, 4)).toContain("Writes run");
});

it("keeps a window open across midnight", async () => {
    expect(await at("2026-12-01T22:00:00Z", 22, 4)).toBeUndefined();
    expect(await at("2026-12-02T03:59:59Z", 22, 4)).toBeUndefined();
    expect(await at("2026-12-02T12:00:00Z", 22, 4)).toContain("Writes run");
});

it("refuses to load without a window, or with an hour that does not exist", async () => {
    await expect(run(loadPlugin(file))).rejects.toThrow("pluginSettings");
    await expect(load(2, 24)).rejects.toThrow("endHour");
});
