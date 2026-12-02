// Owns a display-only queue dashboard with one pinned panel.
import { Effect } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function queuePanels(haumea) {
    return haumea.plugin({
        name: "queue-panels",
        status: () => Effect.succeed([{ label: "Queue", value: "Ready" }]),
        panels: [
            {
                id: "queue",
                title: "Queue health",
                pin: true,
                render: () =>
                    Effect.succeed([
                        { kind: "text", text: "The queue accepts work." },
                        {
                            kind: "rows",
                            rows: [{ label: "Waiting", value: "3" }],
                        },
                        {
                            kind: "table",
                            columns: ["Worker", "State"],
                            rows: [["worker-1", "Ready"]],
                        },
                        { kind: "meter", label: "Capacity", value: 3, max: 10 },
                        {
                            kind: "link",
                            label: "Queue guide",
                            href: "https://example.com/queue",
                        },
                    ]),
            },
        ],
    });
}
