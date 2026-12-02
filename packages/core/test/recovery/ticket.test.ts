// Real Engine restarts close uncertainty when the plugin confirms a cut write.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { runTicket, type Plugin, run } from "../../src/testing.ts";

it.each(["done", "not done"] as const)(
    "a real Ticket restart records %s with no unchecked outcome",
    async (answer) => {
        let writes = 0;
        let lookups = 0;

        const plugin: Plugin = (haumea) =>
            haumea.plugin({
                name: "receipt",
                tools: [
                    haumea.tool({
                        name: "receipt_write",
                        description: "Write with a receipt",
                        parameters: haumea.Schema.Struct({}),
                        run: () =>
                            Effect.sync(() => {
                                writes++;

                                return "written";
                            }),
                        reconcile: () =>
                            Effect.sync(() => {
                                lookups++;

                                return answer;
                            }),
                    }),
                ],
            });

        const first = await run(
            runTicket({
                plugin,
                policy: { tools: [{ tool: "receipt_write", tier: "auto" }] },
                turns: [
                    { calls: [{ id: "cut", tool: "receipt_write", args: {} }] },
                ],
                stopAt: { callId: "cut", at: "outcome" },
            })
        );

        expect(first.journal.outcomes).toEqual([]);

        const second = await run(
            first.restart({
                turns: [
                    { report: { state: "blocked", text: "Recovery checked." } },
                ],
            })
        );

        expect(second.journal.outcomes[0]?.output.text).toContain(
            "tool's reconcile"
        );
        expect(second.journal.outcomes[0]?.output.isError).toBe(
            answer === "not done"
        );
        expect(
            second.ticket.uncertain?.filter(
                (entry) => entry.checkedAt === undefined
            ) ?? []
        ).toEqual([]);
        expect({ writes, lookups }).toEqual({ writes: 1, lookups: 1 });
    }
);
