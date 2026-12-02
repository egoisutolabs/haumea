// Owns a dashboard frame that reads the dashboard's state: open Tickets by Source, drawn as bars.
import { Effect } from "effect";

// The block names `data: ["tickets"]`, so the dashboard posts its open Tickets to the frame: after the frame
// loads, and at each refresh. The frame only listens. It cannot ask the dashboard for anything.
const page = `<title>Open Tickets by Source</title>
<style>
    body { margin: 0; padding: 8px; font: 12px system-ui, sans-serif; color: #334155; background: #ffffff; }
    .row { display: grid; grid-template-columns: 8rem 1fr; gap: 8px; align-items: center; margin: 4px 0; }
    .bar { height: 12px; border-radius: 3px; background: #0284c7; }
    @media (prefers-color-scheme: dark) {
        body { color: #cbd5e1; background: #0f172a; }
        .bar { background: #38bdf8; }
    }
</style>
<p id="total">Waiting for the dashboard.</p>
<div id="bars"></div>
<script>
    const render = (views) => {
        const tickets = views.tickets ?? [];
        const counts = new Map();

        for (const ticket of tickets) {
            const source = ticket.source || "no Source";
            counts.set(source, (counts.get(source) ?? 0) + 1);
        }

        const most = Math.max(1, ...counts.values());
        const sorted = [...counts].sort((left, right) => right[1] - left[1]);

        document.getElementById("total").textContent = tickets.length + " open Tickets";
        document.getElementById("bars").replaceChildren(
            ...sorted.map(([source, count]) => {
                const row = document.createElement("div");
                const label = document.createElement("span");
                const bar = document.createElement("div");

                row.className = "row";
                bar.className = "bar";
                // textContent, never innerHTML: a Source id or a title is text that this plugin did not write.
                label.textContent = source + ": " + count;
                bar.style.width = (count / most) * 100 + "%";
                row.append(label, bar);
                return row;
            })
        );
    };

    // Check the type: only the dashboard's message is for this script.
    window.addEventListener("message", (e) => { if (e.data?.type === "haumea:data") render(e.data.data) });
</script>`;

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function frameTickets(haumea) {
    return haumea.plugin({
        name: "frame-tickets",
        panels: [
            {
                id: "by-source",
                title: "Open Tickets by Source",
                pin: true,
                render: () =>
                    Effect.succeed([
                        {
                            kind: "frame",
                            height: 180,
                            html: page,
                            data: ["tickets"],
                        },
                    ]),
            },
        ],
    });
}
