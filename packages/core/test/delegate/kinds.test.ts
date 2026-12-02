// Owns named-helper selection, fixed instructions and inherited tool hooks.
import { Effect } from "effect";
import { expect, it } from "vitest";
import {
    helperPrompt,
    DEFAULT_DELEGATE_SETTINGS,
    delegateDescription,
    kindPrompt,
} from "../../src/executor/delegate.ts";
import {
    runTicket,
    type Plugin,
    type TicketTurn,
    run,
} from "../../src/testing.ts";

const kind = {
    name: "reader",
    description: "Read the status.",
    prompt: "Explain the status.",
};

const blocked: TicketTurn = {
    report: { state: "blocked", text: "Check ended." },
};

const read: TicketTurn = {
    calls: [{ id: "read", tool: "status_read", args: {} }],
};

const findings: TicketTurn = { text: "The check ended." };

const delegate = (agent?: string): TicketTurn => ({
    calls: [
        {
            id: "delegate",
            tool: "haumea_delegate",
            args:
                agent === undefined
                    ? { brief: "Read." }
                    : { brief: "Read.", agent },
        },
    ],
});

const plugin: Plugin = (api) =>
    api.plugin({
        agents: [kind, { ...kind, name: "no-tools", tools: [] }],
        tools: [
            api.tool({
                name: "status_read",
                description: "Status.",
                parameters: api.Schema.Struct({}),
                readOnly: true,
                run: () => Effect.succeed("healthy"),
            }),
        ],
    });

it("lists descriptions and appends the unchanged host rules after a kind's instructions", () => {
    const fixed = helperPrompt("Ticket", "Scope");
    expect(kindPrompt("Ticket", "Scope")).toBe(fixed);
    expect(kindPrompt("Ticket", "Scope", kind)).toBe(
        `${kind.prompt}\n\n${fixed}`
    );
    expect(delegateDescription(DEFAULT_DELEGATE_SETTINGS, [kind])).toContain(
        "reader: Read the status."
    );
});

it("answers an unknown helper name with available names without starting a helper", async () => {
    const result = await run(
        runTicket({
            plugin,
            policy: { tools: [] },
            turns: [delegate("missing"), blocked],
        })
    );

    expect(result.calls).toEqual([]);
    expect(result.refused).toMatchObject([
        {
            tool: "haumea_delegate",
            reason: expect.stringContaining('Unknown agent "missing"'),
        },
    ]);
    expect(result.refused[0]?.reason).toContain("reader: Read the status.");
    expect(result.refused[0]?.reason).toContain("no-tools: Read the status.");
});

it.each([undefined, "reader"])(
    "keeps the session tools when agent or its patterns are omitted: %s",
    async (agent) => {
        const result = await run(
            runTicket({
                plugin,
                policy: { tools: [{ tool: "status_read", tier: "read" }] },
                turns: [delegate(agent), read, findings, blocked],
            })
        );

        expect(result.calls).toMatchObject([
            { id: "k-test-request/delegate:1", tool: "status_read" },
        ]);
    }
);

it("gives a helper with an empty pattern list no tools, including host tools", async () => {
    const result = await run(
        runTicket({
            plugin,
            policy: { tools: [{ tool: "*", tier: "auto" }] },
            turns: [delegate("no-tools"), findings, blocked],
        })
    );

    expect(result.calls).toEqual([]);
    expect(result.journal.intents).toEqual([]);
    expect(result.report?.state).toBe("blocked");
});
