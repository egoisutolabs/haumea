// Test a plugin's call, evidence and reply through the public Ticket harness.
import { runTicket, run } from "@haumea/core/testing";
import { expect, it } from "vitest";

it("answers who is on call with a checked fact and a delivered reply", async () => {
    const result = await run(
        runTicket({
            plugin: new URL("./on-call.mjs", import.meta.url),
            text: "Who is on call for payments?",
            policy: { tools: [{ tool: "on_call_*", tier: "read" }] },
            turns: [
                {
                    calls: [
                        {
                            id: "lookup",
                            tool: "on_call_lookup",
                            args: { team: "payments" },
                        },
                    ],
                },
                {
                    report: {
                        state: "ready",
                        text: "Alice is on call [1].",
                        evidence: [
                            {
                                call_id: "lookup",
                                claim: "The payments rota names Alice",
                                quote: "payments: Alice",
                            },
                        ],
                    },
                },
            ],
        })
    );

    expect(result.calls).toMatchObject([
        {
            id: "lookup",
            args: { team: "payments" },
            output: { text: "payments: Alice" },
        },
    ]);
    expect(result.journal.intents).toMatchObject([
        { id: "lookup", replay: "safe" },
    ]);
    expect(result.journal.outcomes).toMatchObject([
        { id: "lookup", output: { isError: false } },
    ]);
    expect(result.report).toMatchObject({
        state: "ready",
        evidence: [{ callId: "lookup" }],
    });
    expect(result.ticket.ended?.by).toBe("executor");
    expect(result.refused).toEqual([]);
    expect(
        result.messages.some((message) =>
            message.text.includes("Alice is on call [1].")
        )
    ).toBe(true);
});
