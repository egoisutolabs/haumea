// @ts-check
// A slow read that shows its progress and answers a table: the model reads the text, a person who watches reads
// each progress line, and the Ticket's history keeps the rows as structured data.
import { Effect } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function fleetCheck(haumea) {
    return haumea.plugin({
        name: "fleet-check",
        tools: [
            haumea.tool({
                name: "fleet_check",
                description: "Check the health of each host of a fleet.",
                parameters: haumea.args({
                    hosts: { type: "string[]", min: 1, max: 50 },
                }),
                readOnly: true,
                run: ({ hosts }) =>
                    Effect.gen(function* () {
                        // The running call is the service ToolCall: its id, its deadline and its progress line.
                        const call = yield* haumea.ToolCall;
                        const rows = [];

                        for (const [index, host] of hosts.entries()) {
                            // Replace this line with the real check: an Effect, which the host interrupts
                            // when the call's deadline passes.
                            rows.push({
                                host,
                                healthy: !host.endsWith("-down"),
                            });
                            // A preview for a person: it is never stored, and nothing decides by it.
                            yield* call.progress(
                                `${index + 1} of ${hosts.length} hosts checked`
                            );
                        }

                        const healthy = rows.filter(
                            (row) => row.healthy
                        ).length;

                        return {
                            text: `${healthy} of ${rows.length} hosts are healthy.`,
                            data: { rows },
                        };
                    }),
            }),
        ],
    });
}
