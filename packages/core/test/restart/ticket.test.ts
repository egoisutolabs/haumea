// Two real Promise harness restarts preserve the first cut call's result and uncertainty.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { runTicket, type Plugin, run } from "../../src/testing.ts";
import { blocked } from "../support/testing-ticket.ts";

it.each(["read", "write", "done", "not done", "unknown"] as const)(
    "keeps the recovery of %s through a second runTicket restart",
    async (kind) => {
        let runs = 0;
        let probes = 0;
        let lookups = 0;

        const plugin: Plugin = (h) => {
            const definition = {
                name: "operation",
                description: "An operation with a receipt",
                parameters: h.Schema.Struct({}),
                readOnly: kind === "read",
                run: () =>
                    Effect.sync(() => {
                        runs++;

                        return "ran";
                    }),
            };

            const reconcile = () =>
                Effect.sync(() => {
                    lookups++;

                    return kind === "done" || kind === "not done"
                        ? kind
                        : undefined;
                });

            return h.plugin({
                name: "restart",
                tools: [
                    h.tool(
                        kind === "read" || kind === "write"
                            ? definition
                            : { ...definition, reconcile }
                    ),
                    h.tool({
                        name: "probe",
                        description: "Read a service",
                        parameters: h.Schema.Struct({}),
                        readOnly: true,
                        run: () =>
                            Effect.sync(() => {
                                probes++;

                                return "ok";
                            }),
                    }),
                ],
            });
        };

        const first = await run(
            runTicket({
                plugin,
                policy: {
                    tools: [
                        {
                            tool: "operation",
                            tier: kind === "read" ? "read" : "auto",
                        },
                        { tool: "probe", tier: "read" },
                    ],
                },
                turns: [
                    { calls: [{ id: "cut", tool: "operation", args: {} }] },
                ],
                stopAt: { callId: "cut", at: "outcome" },
            })
        );

        const second = await run(
            first.restart({
                turns: [{ calls: [{ id: "next", tool: "probe", args: {} }] }],
                stopAt: { callId: "next", at: "intent" },
            })
        );

        const third = await run(second.restart({ turns: [blocked] }));
        const unknown = kind === "write" || kind === "unknown";

        expect(second.ticket.uncertain ?? []).toHaveLength(unknown ? 1 : 0);
        expect(third.ticket.uncertain ?? []).toEqual(
            second.ticket.uncertain ?? []
        );
        expect(third.ticket.assignments).toHaveLength(3);
        expect(
            third.journal.outcomes.find((entry) => entry.id === "cut")
        ).toEqual(second.journal.outcomes.find((entry) => entry.id === "cut"));
        expect(runs).toBe(kind === "read" ? 2 : 1);
        expect(probes).toBe(1);
        expect(lookups).toBe(
            kind === "read" || kind === "write" ? 0 : kind === "unknown" ? 2 : 1
        );
    }
);
