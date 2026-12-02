// The offline rule model's call ids are unique across Tickets, so a tool can use `call.id` as an idempotency key
// and each piece of evidence names its own call.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { offlineModel } from "../../src/testing.ts";

const ask = (ticket: string, text: string) =>
    Effect.runPromise(
        offlineModel.generate({
            system: `You are the worker.\n\nTicket ${ticket}: A request\n\nScope: x`,
            messages: [{ role: "user", text: `> ${text}` }],
            tools: [
                { name: "incidents_open", description: "", parameters: {} },
                { name: "incidents_ack", description: "", parameters: {} },
            ],
        })
    );

it("gives the same first call of two Tickets two different ids, each with its Ticket", async () => {
    const first = await ask("k-msg-1", "call incidents_open {}");
    const second = await ask("k-msg-2", "call incidents_ack {}");

    expect(first.toolCalls?.[0]).toMatchObject({
        id: "offline-k-msg-1-call-1",
        name: "incidents_open",
    });
    expect(second.toolCalls?.[0]).toMatchObject({
        id: "offline-k-msg-2-call-1",
        name: "incidents_ack",
    });
});

it("cites the call it reports under that call's own id and tool", async () => {
    const result = {
        id: "offline-k-msg-2-call-1",
        name: "incidents_ack",
        text: "Acknowledged INC-2.",
        isError: false,
    };

    const report = await Effect.runPromise(
        offlineModel.generate({
            system: "Ticket k-msg-2: A request",
            messages: [
                { role: "user", text: "> call incidents_ack {}" },
                {
                    role: "assistant",
                    text: "",
                    toolCalls: [
                        { id: result.id, name: result.name, arguments: {} },
                    ],
                },
                { role: "tool", results: [result] },
            ],
            tools: [{ name: "incidents_ack", description: "", parameters: {} }],
        })
    );

    expect(report.toolCalls?.[0]?.arguments).toMatchObject({
        state: "ready",
        evidence: [
            {
                call_id: "offline-k-msg-2-call-1",
                claim: "The answer of incidents_ack.",
                quote: "Acknowledged INC-2.",
            },
        ],
    });
});
