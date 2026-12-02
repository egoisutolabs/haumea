// Owns a dashboard frame: a bar chart that a script inside the frame draws as inline SVG.
import { Effect } from "effect";

// The frame gets its numbers only as text inside the HTML. Its block names no `data`, so the dashboard posts nothing.
// "<" is written as an escape, so no value can end the script element.
/** @param {ReadonlyArray<{ label: string, waiting: number }>} value The chart's numbers. */
const literal = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");

/** @param {ReadonlyArray<{ label: string, waiting: number }>} hours The chart's numbers. */
const page = (hours) => `<title>Waiting work</title>
<style>
    body { margin: 0; padding: 8px; font: 12px system-ui, sans-serif; color: #334155; background: #ffffff; }
    svg { display: block; width: 100%; height: 150px; }
    rect { fill: #0284c7; }
    rect:hover { fill: #075985; }
    line { stroke: #cbd5e1; }
    text { fill: #334155; font-size: 11px; text-anchor: middle; }
    @media (prefers-color-scheme: dark) {
        body { color: #cbd5e1; background: #0f172a; }
        rect { fill: #38bdf8; }
        rect:hover { fill: #7dd3fc; }
        line { stroke: #475569; }
        text { fill: #cbd5e1; }
    }
</style>
<p>Waiting work, by hour</p>
<svg id="chart" viewBox="0 0 300 150" role="img" aria-label="Waiting work, by hour"></svg>
<script>
    const hours = ${literal(hours)};
    const chart = document.getElementById("chart");
    const most = Math.max(1, ...hours.map((hour) => hour.waiting));
    const step = 300 / hours.length;

    const add = (name, attributes, text) => {
        const node = document.createElementNS("http://www.w3.org/2000/svg", name);
        for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
        if (text !== undefined) node.textContent = text;
        chart.append(node);
        return node;
    };

    hours.forEach((hour, index) => {
        const height = (hour.waiting / most) * 100;
        const middle = index * step + step / 2;
        // One bar, with a gap to the next one. Hovering it names its value.
        const bar = add("rect", { x: index * step + 2, y: 120 - height, width: step - 4, height, rx: 3 });
        bar.append(Object.assign(document.createElementNS("http://www.w3.org/2000/svg", "title"), { textContent: hour.label + ": " + hour.waiting + " waiting" }));
        add("text", { x: middle, y: 114 - height }, String(hour.waiting));
        add("text", { x: middle, y: 138 }, hour.label);
    });
    add("line", { x1: 0, y1: 120, x2: 300, y2: 120 });
</script>`;

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function frameChart(haumea) {
    // A real plugin reads these from its own client at each render.
    const hours = [
        { label: "09h", waiting: 3 },
        { label: "10h", waiting: 7 },
        { label: "11h", waiting: 4 },
        { label: "12h", waiting: 9 },
        { label: "13h", waiting: 6 },
    ];

    return haumea.plugin({
        name: "frame-chart",
        panels: [
            {
                id: "waiting",
                title: "Waiting work",
                render: () =>
                    Effect.succeed([
                        { kind: "text", text: "The last five hours." },
                        { kind: "frame", height: 220, html: page(hours) },
                    ]),
            },
        ],
    });
}
