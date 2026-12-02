// Scripted plugin and turns used by Ticket harness regressions.
import { Effect } from "effect";
import type { Plugin, TicketTurn } from "../../src/testing.ts";

/** A read tool and a freeze hook for the real Ticket harness. */
export const plugin: Plugin = (haumea) =>
    haumea.plugin({
        name: "maintenance",
        tools: [
            haumea.tool({
                name: "service_check",
                description: "Check a service.",
                parameters: haumea.Schema.Struct({
                    target: haumea.Schema.String,
                }),
                readOnly: true,
                run: ({ target }) => Effect.succeed(`${target}: ok`),
            }),
        ],
        hooks: haumea.hooks({
            toolCall: ({ call }) =>
                Effect.sync(() =>
                    call.args["target"] === "frozen"
                        ? { deny: "change freeze" }
                        : undefined
                ),
        }),
    });

/** One scripted tool call. */
export const call = (id: string, target = "api"): TicketTurn => ({
    calls: [{ id, tool: "service_check", args: { target } }],
});

/** A Report that waits for a person. */
export const blocked: TicketTurn = {
    report: { state: "blocked", text: "A person must check." },
};

/** A Report with evidence from the tool. */
export const ready: TicketTurn = {
    report: {
        state: "ready",
        text: "Healthy [1].",
        evidence: [
            { call_id: "c1", claim: "Service is healthy", quote: "api: ok" },
        ],
    },
};
