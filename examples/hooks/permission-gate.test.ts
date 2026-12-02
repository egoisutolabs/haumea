// The Effect guard over a tool it does not own: a tagged refusal is a wish for a person's approval.
import { it } from "@effect/vitest";
import {
    runTicket,
    guardToolCall,
    loadPlugin,
    run as runEffect,
} from "@haumea/core/testing";
import { Effect } from "effect";
import { expect } from "vitest";

const file = new URL("./permission-gate.ts", import.meta.url);
const shell = [{ name: "shell_run", answer: "ran" }];
const policy = { tools: [{ tool: "shell_run", tier: "auto" }] } as const;

it.effect(
    "asks a person for a dangerous command, and lets a safe one run",
    () =>
        Effect.gen(function* () {
            const plugin = yield* loadPlugin(file);

            expect(
                yield* guardToolCall(plugin, {
                    policy,
                    tool: "shell_run",
                    args: { command: "sudo reboot" },
                    tools: shell,
                })
            ).toEqual({
                tier: "confirm",
                confirm: "permission-gate: Dangerous command: sudo reboot",
            });

            expect(
                (yield* guardToolCall(plugin, {
                    policy,
                    tool: "shell_run",
                    args: { command: "ls" },
                    tools: shell,
                })).output?.text
            ).toBe("ran");
        })
);

it("waits for the person's answer inside a Ticket of the real host", async () => {
    const asked: Array<string> = [];

    const run = await runEffect(
        runTicket({
            plugin: file,
            tools: shell,
            policy,
            answerApproval: (request) => {
                asked.push(request.tool);

                return "deny";
            },
            turns: [
                {
                    calls: [
                        {
                            id: "wipe",
                            tool: "shell_run",
                            args: { command: "rm -rf /srv" },
                        },
                    ],
                },
                { report: { state: "blocked", text: "The person said no." } },
            ],
        })
    );

    expect(asked).toEqual(["shell_run"]);
    expect(run.calls).toEqual([]);
    expect(run.approvals[0]?.state).toBe("deny");
});
