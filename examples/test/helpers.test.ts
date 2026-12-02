// Test error paths and call context with small plugin functions.
import { loadPlugin, callTool, runCommand, run } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect, it } from "vitest";

it("passes a call id, checks arguments, and preserves an unknown outcome", async () => {
    const plugin = await run(
        loadPlugin((h) =>
            h.plugin({
                tools: [
                    h.tool({
                        name: "repair",
                        description: "",
                        parameters: h.Schema.Struct({ host: h.Schema.String }),
                        run: ({ host }) =>
                            Effect.gen(function* () {
                                if (host === "down")
                                    throw new Error("lost connection");

                                return (yield* h.ToolCall).id;
                            }),
                    }),
                ],
            })
        )
    );

    expect(
        await run(callTool(plugin, "repair", { host: "up" }, "c7"))
    ).toMatchObject({ text: "c7", isError: false });
    expect(await run(callTool(plugin, "repair", { host: 7 }))).toMatchObject({
        isError: true,
    });
    expect(
        await run(callTool(plugin, "repair", { host: "down" }))
    ).toMatchObject({
        isError: true,
        unknownOutcome: true,
    });
    await expect(run(callTool(plugin, "missing", {}))).rejects.toThrow(
        "no tool missing"
    );
});

it("captures command context and reports missing commands and rejected runs", async () => {
    const plugin = await run(
        loadPlugin((h) =>
            h.plugin({
                commands: [
                    h.command({
                        name: "hello",
                        description: "",
                        run: (words) =>
                            Effect.gen(function* () {
                                const ctx = yield* h.CurrentCommand;

                                if (words.length === 0)
                                    return yield* Effect.fail(
                                        new Error("need a name")
                                    );

                                yield* ctx.say(
                                    `${words[0]}:${ctx.env["TEAM"]}:${ctx.cwd}:${ctx.config}`
                                );
                            }),
                    }),
                ],
            })
        )
    );

    expect(
        await run(
            runCommand(plugin, "hello", ["Sam"], {
                env: { TEAM: "ops" },
                cwd: "home",
                config: "setup.json",
            })
        )
    ).toEqual(["Sam:ops:home:setup.json"]);
    await expect(run(runCommand(plugin, "hello"))).rejects.toThrow(
        "need a name"
    );
    await expect(run(runCommand(plugin, "missing"))).rejects.toThrow(
        "no command missing"
    );
});
