// Plugin authors can see real authority, durable calls, and recovery through the Promise harness.
import { Effect } from "effect";
import { inspect } from "node:util";
import { expect, it, vi } from "vitest";
import {
    runTicket,
    type TicketTurn,
    run as runEffect,
} from "../../src/testing.ts";

import { plugin, call, blocked, ready } from "../support/testing-ticket.ts";

it("keeps the Policy's refusal and a hook's reason without writing intents or asking Approvals", async () => {
    const result = await runEffect(
        runTicket({
            plugin,
            policy: {
                tools: [
                    {
                        tool: "service_check",
                        args: { target: "frozen" },
                        tier: "confirm",
                    },
                ],
            },
            turns: [call("denied"), call("frozen", "frozen"), blocked],
        })
    );

    expect(result.calls).toEqual([]);
    expect(result.journal.intents).toEqual([]);
    expect(result.approvals).toEqual([]);
    expect(result.refused).toHaveLength(2);
    expect(result.refused[0]?.reason).toMatch(/denied|policy/i);
    expect(result.refused[1]?.reason).toContain("change freeze");
});

it.each(["approve", "deny"] as const)(
    "uses the real Approval when the person answers %s",
    async (verdict) => {
        const result = await runEffect(
            runTicket({
                plugin,
                policy: { tools: [{ tool: "service_check", tier: "confirm" }] },
                turns: [call("c1"), blocked],
                answerApproval: (request) => {
                    expect(request.tool).toBe("service_check");

                    return verdict;
                },
            })
        );

        expect(result.approvals).toMatchObject([{ state: verdict }]);
        expect(
            result.messages.some((message) => message.purpose === "approval")
        ).toBe(true);
        expect(result.calls).toHaveLength(verdict === "approve" ? 1 : 0);

        if (verdict === "approve")
            expect(result.journal.intents[0]?.approvalId).toBe(
                result.approvals[0]?.request.id
            );
        else expect(result.refused[0]?.reason).toMatch(/denied/i);
    }
);

it.each([
    ["read", "outcome", 2],
    ["auto", "outcome", 1],
    ["read", "intent", 1],
] as const)(
    "reconciles a cut %s at %s through a second Engine process",
    async (tier, at, count) => {
        const first = await runEffect(
            runTicket({
                plugin,
                policy: { tools: [{ tool: "service_check", tier }] },
                turns: [call("c1")],
                stopAt: { callId: "c1", at },
            })
        );

        expect(first.calls).toHaveLength(at === "outcome" ? 1 : 0);
        expect(first.journal.intents).toHaveLength(1);
        expect(first.journal.outcomes).toEqual([]);

        const second = await runEffect(
            first.restart({
                turns: [tier === "read" ? ready : blocked],
            })
        );

        expect(second.calls.map((entry) => entry.id)).toEqual(
            Array.from({ length: count }, () => "c1")
        );
        expect(second.ticket.assignments?.[0]?.endedReason).toBe(
            "host restarted"
        );
        expect(second.ticket.assignments).toHaveLength(2);
        expect(second.journal.outcomes[0]?.output.unknownOutcome).toBe(
            tier === "auto" ? true : undefined
        );

        expect(second.ticket.uncertain ?? []).toHaveLength(
            tier === "auto" ? 1 : 0
        );
        expect(first.journal.outcomes).toEqual([]);
        await expect(
            runEffect(first.restart({ turns: [blocked] }))
        ).rejects.toThrow("already restarted");
    }
);

it("fails on an unanswered Approval and an exhausted script", async () => {
    await expect(
        runEffect(
            runTicket({
                plugin,
                policy: { tools: [{ tool: "service_check", tier: "confirm" }] },
                turns: [call("c1")],
            })
        )
    ).rejects.toThrow("needs answerApproval");
    await expect(
        runEffect(runTicket({ plugin, policy: { tools: [] }, turns: [] }))
    ).rejects.toThrow("script ended");
});

it("keeps the process deadline when a plugin start never settles", async () => {
    let started = false;

    const result = runEffect(
        runTicket({
            plugin: (h) =>
                h.plugin({
                    name: "stuck",
                    start: Effect.andThen(
                        Effect.sync(() => {
                            started = true;
                        }),
                        Effect.never
                    ),
                }),
            policy: { tools: [] },
            turns: [],
            timeoutMs: 20,
        })
    ).then(
        () => "completed",
        (error) => String(error)
    );

    expect(
        await Promise.race([
            result,
            new Promise<string>((resolve) =>
                setTimeout(() => resolve("still waiting"), 200)
            ),
        ])
    ).toMatch(/Timeout/);
    expect(started).toBe(true);
});

it("says why the host refused a Report: in the error when the script ends there, and in `refused` when it goes on", async () => {
    const wrongQuote: TicketTurn = {
        report: {
            state: "ready",
            text: "The service is fine [1].",
            evidence: [
                { call_id: "c1", claim: "It answered", quote: "all green" },
            ],
        },
    };

    const policy = {
        tools: [{ tool: "service_check", tier: "read" }],
    } as const;

    await expect(
        runEffect(
            runTicket({ plugin, policy, turns: [call("c1"), wrongQuote] })
        )
    ).rejects.toThrow(
        /script ended before a final Report or cut point\. The host refused the script's last Report: The evidence does not hold:\nc1 \(service_check\): the quote is not in the result of this call/
    );

    const result = await runEffect(
        runTicket({
            plugin,
            policy,
            turns: [call("c1"), wrongQuote, blocked],
        })
    );

    expect(result.report?.state).toBe("blocked");
    expect(result.refused).toEqual([
        {
            id: expect.stringMatching(/^test-report-/),
            tool: "haumea_report",
            reason: expect.stringContaining(
                "the quote is not in the result of this call"
            ),
        },
    ]);
});

it("refuses a tool rule with a tier that does not exist before any process starts", async () => {
    await expect(
        runEffect(
            runTicket({
                plugin,
                // SAFETY: a test in plain JavaScript has no types, so any text can stand where a tier belongs.
                policy: {
                    tools: [{ tool: "service_check", tier: "write" }],
                } as never,
                turns: [call("c1"), blocked],
            })
        )
    ).rejects.toThrow(
        'The tool rule policy.tools[0] has the tier "write", which does not exist. The tiers are read, auto, confirm and deny.'
    );
});

it("fails with the loader's own message when the plugin does not load", async () => {
    const run = runEffect(
        runTicket({
            plugin: (haumea) =>
                haumea.configure({
                    settings: haumea.Settings()(
                        "rota",
                        haumea.Schema.Struct({ token: haumea.Schema.String })
                    ),
                    make: () => ({}),
                }),
            policy: { tools: [] },
            turns: [blocked],
        })
    );

    await expect(run).rejects.toThrow(
        "`pluginSettings.rota.token` is missing: the plugin rota needs it."
    );
    await expect(run).rejects.not.toThrow("Effect.tryPromise");
});

it("prints warnings and errors of the host but not its progress lines, so a hook's thrown cause can be read", async () => {
    const lines: Array<string> = [];

    const keep = (...parts: ReadonlyArray<unknown>) => {
        lines.push(parts.map((part) => inspect(part)).join(" "));
    };

    const log = vi.spyOn(console, "log").mockImplementation(keep);
    const error = vi.spyOn(console, "error").mockImplementation(keep);

    try {
        const result = await runEffect(
            runTicket({
                plugin: (haumea) =>
                    haumea.plugin({
                        name: "broken",
                        tools: [
                            haumea.tool({
                                name: "service_check",
                                description: "Check a service.",
                                parameters: haumea.Schema.Struct({
                                    target: haumea.Schema.String,
                                }),
                                run: () => Effect.succeed("ok"),
                            }),
                        ],
                        hooks: haumea.hooks({
                            toolCall: () =>
                                Effect.sync(() => {
                                    throw new Error("boom in hook");
                                }),
                        }),
                    }),
                policy: { tools: [{ tool: "service_check", tier: "read" }] },
                turns: [call("c1"), blocked],
            })
        );

        expect(result.refused[0]?.reason).toContain(
            "A check of the plugin broken failed"
        );
    } finally {
        log.mockRestore();
        error.mockRestore();
    }

    const printed = lines.join("\n");

    expect(printed).toContain("boom in hook");
    expect(printed).not.toContain("model call");
    expect(printed).not.toMatch(/INFO/);
});
