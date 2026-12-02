// Owns checks that named helpers inherit plugin refusal and result hooks.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { runTicket, type TicketTurn, run } from "../../src/testing.ts";

const kind = {
    name: "reader",
    description: "Read status.",
    prompt: "Explain status.",
};

const delegate = (agent: string): TicketTurn => ({
    calls: [
        {
            id: "delegate",
            tool: "haumea_delegate",
            args: { agent, brief: "Read." },
        },
    ],
});

const read: TicketTurn = {
    calls: [{ id: "read", tool: "status_read", args: {} }],
};

const findings: TicketTurn = { text: "The check ended." };

const blocked: TicketTurn = {
    report: { state: "blocked", text: "Check ended." },
};

it("keeps plugin refusals and result hooks on helper calls", async () => {
    const checked: string[] = [];
    const results: string[] = [];

    const result = await run(
        runTicket({
            plugin: (api) =>
                api.plugin({
                    agents: [kind],
                    tools: ["status_read", "status_secret"].map((name) =>
                        api.tool({
                            name,
                            description: "Read status.",
                            readOnly: true,
                            parameters: api.Schema.Struct({}),
                            run: () => Effect.succeed("healthy"),
                        })
                    ),
                    hooks: api.hooks({
                        toolCall: (call) =>
                            Effect.sync(() => {
                                checked.push(call.call.tool);

                                return call.call.tool === "status_secret"
                                    ? { deny: "Private." }
                                    : undefined;
                            }),
                        toolResult: (call) =>
                            Effect.sync(() => {
                                results.push(call.call.tool);
                            }),
                    }),
                }),
            policy: { tools: [{ tool: "*", tier: "read" }] },
            turns: [
                delegate("reader"),
                read,
                { calls: [{ id: "secret", tool: "status_secret", args: {} }] },
                findings,
                blocked,
            ],
        })
    );

    expect(checked).toEqual(["status_read", "status_secret"]);
    expect(results).toEqual(["status_read"]);
    expect(result.calls.map((call) => call.tool)).toEqual(["status_read"]);
    expect(result.journal.intents).toHaveLength(1);
    expect(JSON.stringify(result.journal.transcript)).toContain(
        "status_secret: error"
    );
});
