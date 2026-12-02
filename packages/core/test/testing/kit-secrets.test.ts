// Owns the secrets of the testing kit: `runCommand` redacts what a command says and throws as the `haumea`
// command does, and `runTicket` loads the plugin with the settings and secrets that `loadPlugin` takes.
import { Effect } from "effect";
import { expect, it } from "vitest";
import type { Plugin } from "../../src/plugins/api.ts";
import { loadPlugin, runCommand, runTicket, run } from "../../src/testing.ts";

const rota: Plugin = (h) =>
    h.configure({
        settings: h.Settings()(
            "rota",
            h.Schema.Struct({ token: h.Schema.String })
        ),
        make: ({ token }) => ({
            tools: [
                h.tool({
                    name: "rota_token",
                    description: "Say the token",
                    parameters: h.Schema.Struct({}),
                    run: () => Effect.succeed(`token ${token}`),
                }),
            ],
            commands: [
                h.command({
                    name: "rota-show",
                    description: "Show what the command reads",
                    run: (words) =>
                        Effect.gen(function* () {
                            const command = yield* h.CurrentCommand;
                            const stored = command.secrets["STORED"];

                            if (words[0] === "fail")
                                return yield* Effect.fail(
                                    new Error(`no ${token}, no ${stored}`)
                                );

                            yield* command.say(`${token} ${stored}`);
                        }),
                }),
            ],
        }),
    });

const load = { settings: { rota: { token: "abc12345" } } };
const secrets = { ROTA_TOKEN: "abc12345" };
const stored = { secrets: { STORED: "stored-secret-1" } };

it("redacts in a command's output the secrets given to loadPlugin and the stored secrets of the test's context", async () => {
    const plugin = await run(loadPlugin(rota, { ...load, secrets }));

    expect(await run(runCommand(plugin, "rota-show", [], stored))).toEqual([
        "[redacted:env:ROTA_TOKEN] [redacted:env:STORED]",
    ]);
});

it("redacts the same secrets in the error that a command throws", async () => {
    const plugin = await run(loadPlugin(rota, { ...load, secrets }));

    await expect(
        run(runCommand(plugin, "rota-show", ["fail"], stored))
    ).rejects.toThrow("no [redacted:env:ROTA_TOKEN], no [redacted:env:STORED]");
});

it("leaves a command's output as it is when the test names no secret", async () => {
    const plugin = await run(loadPlugin(rota, load));

    expect(await run(runCommand(plugin, "rota-show"))).toEqual([
        "abc12345 undefined",
    ]);
});

it("runs a Ticket with a configured plugin: runTicket takes its settings and secrets as loadPlugin does", async () => {
    const result = await run(
        runTicket({
            plugin: rota,
            ...load,
            secrets,
            policy: { tools: [{ tool: "rota_*", tier: "read" }] },
            turns: [
                { calls: [{ id: "c1", tool: "rota_token", args: {} }] },
                { report: { state: "blocked", text: "Done." } },
            ],
        })
    );

    expect(result.calls[0]?.output?.text).toBe(
        "token [redacted:env:ROTA_TOKEN]"
    );
});
