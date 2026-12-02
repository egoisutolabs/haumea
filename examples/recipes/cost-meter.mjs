// Show on the dashboard how often each tool ran, and how many of those calls failed.
import { Effect } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function costMeter(haumea) {
    // Calls that ran since this process started, by tool. A restart starts them at zero.
    /** @type {Map<string, number>} */
    const calls = new Map();
    let failed = 0;

    return haumea.plugin({
        name: "cost-meter",
        hooks: haumea.hooks({
            // `toolResult` runs after a call ran. A refused call never reaches it.
            toolResult: ({ call, result }) =>
                Effect.sync(() => {
                    calls.set(call.tool, (calls.get(call.tool) ?? 0) + 1);

                    if (result.isError) failed += 1;
                }),
        }),
        panels: [
            {
                id: "calls",
                title: "Tool calls",
                pin: true,
                render: () =>
                    Effect.sync(() => {
                        const total = [...calls.values()].reduce(
                            (sum, count) => sum + count,
                            0
                        );

                        // The busiest tools first. A rows block holds at most 50 rows; ten are enough here.
                        const busiest = [...calls]
                            .sort((left, right) => right[1] - left[1])
                            .slice(0, 10);

                        return [
                            {
                                kind: "text",
                                text: `${total} calls since the start.`,
                            },
                            {
                                kind: "rows",
                                rows: busiest.map(([tool, count]) => ({
                                    label: tool,
                                    value: String(count),
                                })),
                            },
                            // A meter needs max > 0, also before the first call.
                            {
                                kind: "meter",
                                label: "Failed calls",
                                value: failed,
                                max: Math.max(1, total),
                            },
                        ];
                    }),
            },
        ],
    });
}
