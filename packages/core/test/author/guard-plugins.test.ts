// A guard plugin is tested against tools it does not own: several plugins together, stand-in tools, and the
// hooks' whole verdict. A script that calls a tool nobody offers fails, and a hook's wrong answer is named.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { definePlugin } from "../../src/plugins/contribution.ts";
import {
    checkToolCall,
    guardToolCall,
    loadPlugin,
    loadPluginSet,
    runTicket,
    type Plugin,
    run as runEffect,
} from "../../src/testing.ts";

const gate: Plugin = (haumea) =>
    haumea.plugin({
        name: "permission-gate",
        hooks: haumea.hooks({
            toolCall: ({ call }) =>
                Effect.sync(() =>
                    call.tool === "shell_run" &&
                    String(call.args["command"]).includes("rm -rf")
                        ? {
                              confirm: `Dangerous command: ${String(call.args["command"])}`,
                          }
                        : undefined
                ),
        }),
    });

const workbench: Plugin = (haumea) =>
    haumea.plugin({
        name: "workbench",
        tools: [
            haumea.tool({
                name: "shell_run",
                description: "Run a shell command.",
                parameters: haumea.args({ command: "string" }),
                run: ({ command }) => Effect.succeed(`ran: ${command}`),
            }),
        ],
    });

const event = (command: string) => ({
    ticket: { id: "t", title: "T" },
    call: { id: "c", tool: "shell_run", args: { command } },
    tier: "auto" as const,
});

it("shows a hook's confirm, its deny and its silence as three different answers", async () => {
    const plugin = await runEffect(loadPlugin(gate));

    expect(
        await runEffect(checkToolCall(plugin, event("sudo rm -rf /")))
    ).toEqual({
        confirm: "permission-gate: Dangerous command: sudo rm -rf /",
    });
    expect(await runEffect(checkToolCall(plugin, event("ls")))).toBeUndefined();

    const frozen = await runEffect(
        loadPlugin((haumea) =>
            haumea.plugin({
                name: "freeze",
                hooks: haumea.hooks({
                    toolCall: () => Effect.sync(() => ({ deny: "frozen" })),
                }),
            })
        )
    );

    expect(
        await runEffect(checkToolCall([plugin, frozen], event("sudo rm -rf /")))
    ).toEqual({
        deny: "The plugin freeze refused the call: frozen",
    });
});

it("guards a tool of another plugin when both are loaded together", async () => {
    const plugins = await runEffect(loadPluginSet([gate, workbench]));
    const policy = { tools: [{ tool: "shell_run", tier: "auto" as const }] };

    const asked = await runEffect(
        guardToolCall(plugins, {
            policy,
            tool: "shell_run",
            args: { command: "rm -rf /tmp/x" },
        })
    );

    expect(asked).toEqual({
        tier: "confirm",
        confirm: "permission-gate: Dangerous command: rm -rf /tmp/x",
    });

    const ran = await runEffect(
        guardToolCall(plugins, {
            policy,
            tool: "shell_run",
            args: { command: "ls" },
        })
    );

    expect(ran.output?.text).toBe("ran: ls");
});

it("guards a stand-in for a tool that no plugin has, and names the tools when the stand-in is missing", async () => {
    const plugin = await runEffect(loadPlugin(gate));
    const policy = { tools: [{ tool: "shell_run", tier: "auto" as const }] };

    await expect(
        runEffect(
            guardToolCall(plugin, {
                policy,
                tool: "shell_run",
                args: { command: "ls" },
            })
        )
    ).rejects.toThrow(
        'No plugin of this test has the tool shell_run. The tools here: none. Give the plugin that owns it in the list of plugins, or a stand-in: tools: [{ name: "shell_run" }].'
    );

    const ran = await runEffect(
        guardToolCall(plugin, {
            policy,
            tool: "shell_run",
            args: { command: "ls" },
            tools: [{ name: "shell_run", answer: "listed" }],
        })
    );

    expect(ran).toMatchObject({ tier: "auto", output: { text: "listed" } });

    await expect(
        runEffect(
            guardToolCall(await runEffect(loadPluginSet([gate, workbench])), {
                policy,
                tool: "shell_run",
                args: { command: "ls" },
                tools: [{ name: "shell_run" }],
            })
        )
    ).rejects.toThrow("has the name of a tool of the plugin workbench");
});

it("runs a Ticket with a guard and a stand-in tool: the hook's confirm is one Approval", async () => {
    const run = await runEffect(
        runTicket({
            plugins: [gate],
            tools: [
                {
                    name: "shell_run",
                    answer: ({ command }) => `ran: ${String(command)}`,
                },
            ],
            policy: { tools: [{ tool: "shell_run", tier: "auto" }] },
            answerApproval: () => "approve",
            turns: [
                {
                    calls: [
                        {
                            id: "a",
                            tool: "shell_run",
                            args: { command: "rm -rf build" },
                        },
                    ],
                },
                {
                    report: {
                        state: "ready",
                        text: "Removed [1].",
                        evidence: [
                            {
                                call_id: "a",
                                claim: "ran",
                                quote: "ran: rm -rf build",
                            },
                        ],
                    },
                },
            ],
        })
    );

    expect(run.approvals).toHaveLength(1);
    expect(run.calls[0]?.output?.text).toBe("ran: rm -rf build");
    expect(run.report?.state).toBe("ready");
});

it("fails a script that calls a tool nobody offers, with the tools that are there", async () => {
    await expect(
        runEffect(
            runTicket({
                plugin: gate,
                policy: { tools: [{ tool: "service_restart", tier: "auto" }] },
                turns: [
                    { calls: [{ id: "a", tool: "service_restart", args: {} }] },
                ],
            })
        )
    ).rejects.toThrow(
        'The script calls the tool service_restart, which no plugin of this test has. The tools here: none. Give the plugin that owns it in `plugins`, or a stand-in: tools: [{ name: "service_restart" }].'
    );
});

it("refuses a call whose hook answers a wrong form, and fails the test with the forms a hook may answer", async () => {
    const wrong = await runEffect(
        loadPlugin((haumea) =>
            haumea.plugin({
                name: "m6",
                // SAFETY: a plain JavaScript plugin can answer anything, whatever the type says.
                hooks: haumea.hooks({
                    toolCall: () => Effect.succeed({ block: true }) as never,
                }),
            })
        )
    );

    await expect(runEffect(checkToolCall(wrong, event("ls")))).rejects.toThrow(
        'The toolCall hook of the plugin m6 answered an object with the keys block. A toolCall hook answers nothing (the call goes on), { deny: "why" } or { confirm: "why" }.'
    );

    const numeric = await runEffect(
        loadPlugin((haumea) =>
            haumea.plugin({
                name: "m7",
                // SAFETY: as above.
                hooks: haumea.hooks({
                    toolCall: () =>
                        Effect.sync(() => ({ deny: true }) as never),
                }),
            })
        )
    );

    await expect(
        runEffect(
            guardToolCall(numeric, {
                policy: { tools: [{ tool: "shell_run", tier: "auto" }] },
                tool: "shell_run",
                args: {},
                tools: [{ name: "shell_run" }],
            })
        )
    ).rejects.toThrow("answered { deny } with a reason that is not a text");

    // The host itself refuses the call: a check that answered nonsense is not a check that passed.
    const run = await runEffect(
        runTicket({
            plugins: [() => wrongPlugin],
            tools: [{ name: "shell_run" }],
            policy: { tools: [{ tool: "shell_run", tier: "auto" }] },
            turns: [
                { calls: [{ id: "a", tool: "shell_run", args: {} }] },
                {
                    report: {
                        state: "blocked",
                        text: "A check refused the call.",
                    },
                },
            ],
        })
    );

    expect(run).toMatchObject({
        calls: [],
        refused: [
            {
                tool: "shell_run",
                reason: expect.stringContaining(
                    'answered neither deny nor confirm, so shell_run does not run. A toolCall hook answers nothing (the call goes on), { deny: "why" } or { confirm: "why" }.'
                ),
            },
        ],
    });
});

const wrongPlugin = definePlugin({
    name: "m6",
    // SAFETY: as above.
    hooks: { toolCall: () => Effect.succeed({ block: true }) as never },
});
