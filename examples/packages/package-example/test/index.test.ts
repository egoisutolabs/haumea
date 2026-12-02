// Check the public tool and the Source's shared-secret boundary.
import { callTool, loadPlugin, postSource, run } from "@haumea/core/testing";
import { expect, it } from "vitest";
import plugin from "../src/index.js";

it("repeats the requested text", async () => {
    const loaded = await run(loadPlugin(plugin));
    expect(
        await run(
            callTool(loaded, "plugin_package_example_echo", { text: "hello" })
        )
    ).toMatchObject({ text: "hello", isError: false });
});

it("admits an event only with the Source secret", async () => {
    const loaded = await run(loadPlugin(plugin));
    const source = loaded.sources[0];

    if (source === undefined) throw new Error("Missing Source");
    const body = { thread: "ops", text: "hello" };
    expect(
        (await run(postSource(source, { secret: "test" }, body))).status
    ).toBe(401);

    const accepted = await run(
        postSource(source, { secret: "test" }, body, {
            headers: { "x-haumea-token": "test" },
        })
    );

    expect(accepted.status).toBe(202);
    expect(accepted.admitted).toHaveLength(1);
});
