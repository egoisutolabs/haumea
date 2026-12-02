// A tool with a plain JSON Schema: the model sees the schema as written, and the host refuses arguments that do
// not fit before `run` is called.
import { callTool, loadPlugin, run } from "@haumea/core/testing";
import { expect, it } from "vitest";

const load = () =>
    run(loadPlugin(new URL("./json-schema-tool.mjs", import.meta.url)));

it("runs with arguments that fit the schema", async () => {
    expect(
        (
            await run(
                callTool(await load(), "service_scale", {
                    service: "checkout",
                    replicas: 3,
                })
            )
        ).text
    ).toBe("Scaled checkout to 3 in staging.");
});

it.each([
    [{ service: "checkout" }, "`replicas` is missing."],
    [{ service: "checkout", replicas: 21 }, "`replicas` must be at most 20."],
    [
        { service: "checkout", replicas: 2, environment: "dev" },
        '`environment` must be one of: "staging", "production".',
    ],
    [
        { service: "checkout", replicas: 2, force: true },
        "`force` is not an argument here.",
    ],
])("refuses %j before the tool runs", async (args, fault) => {
    const output = await run(callTool(await load(), "service_scale", args));

    expect(output.isError).toBe(true);
    expect(output.text).toContain(
        `The arguments of service_scale are not valid: ${fault}`
    );
});
