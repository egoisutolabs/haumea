// Progress and structured data: a person who watches reads each line while the tool runs, the outcome keeps the
// rows, and the model reads only the text.
import { runTicket, run as runEffect } from "@haumea/core/testing";
import { expect, it } from "vitest";

it("shows progress while it runs and keeps the rows with the outcome", async () => {
    const run = await runEffect(
        runTicket({
            plugin: new URL("./fleet-check.mjs", import.meta.url),
            policy: { tools: [{ tool: "fleet_check", tier: "read" }] },
            turns: [
                {
                    calls: [
                        {
                            id: "a",
                            tool: "fleet_check",
                            args: { hosts: ["web-1", "web-2-down"] },
                        },
                    ],
                },
                {
                    report: {
                        state: "ready",
                        text: "One host is down [1].",
                        evidence: [
                            {
                                call_id: "a",
                                claim: "checked",
                                quote: "1 of 2 hosts are healthy.",
                            },
                        ],
                    },
                },
            ],
        })
    );

    expect(run.progress).toEqual([
        "fleet_check: 1 of 2 hosts checked",
        "fleet_check: 2 of 2 hosts checked",
    ]);
    expect(run.journal.outcomes[0]?.output).toMatchObject({
        text: "1 of 2 hosts are healthy.",
        data: {
            rows: [
                { host: "web-1", healthy: true },
                { host: "web-2-down", healthy: false },
            ],
        },
    });
    expect(JSON.stringify(run.journal.transcript)).not.toContain(
        'web-2-down\\",\\"healthy'
    );
});
