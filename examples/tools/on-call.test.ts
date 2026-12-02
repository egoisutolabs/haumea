// Test the on-call tool through the public Promise helpers.
import { callTool, loadPlugin, run } from "@haumea/core/testing";
import { expect, it } from "vitest";

it("looks up a team and explains a missing team or invalid arguments", async () => {
    const plugin = await run(
        loadPlugin(new URL("./on-call.mjs", import.meta.url))
    );

    expect(
        await run(callTool(plugin, "on_call_lookup", { team: "payments" }))
    ).toMatchObject({ text: "payments: Alice", isError: false });
    expect(
        await run(callTool(plugin, "on_call_lookup", { team: "unknown" }))
    ).toMatchObject({ text: "No rota for unknown.", isError: true });
    expect(
        await run(callTool(plugin, "on_call_lookup", { team: 7 }))
    ).toMatchObject({
        isError: true,
        text: expect.stringContaining("arguments"),
    });
});
