// Check the status row, the pinned panel with its link, the one-minute cache and a page that does not answer.
import { Effect } from "effect";
import { loadPlugin, run } from "@haumea/core/testing";
import { afterEach, expect, it, vi } from "vitest";

const page = "https://status.test";

const load = () =>
    run(
        loadPlugin(new URL("./status-page.mjs", import.meta.url), {
            settings: { "status-page": { page } },
        })
    );

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it("shows the page's state as a status row and in a pinned panel that links to the page", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));

    const fetcher = vi.fn<typeof fetch>(async () =>
        Response.json({ state: "degraded" })
    );

    vi.stubGlobal("fetch", fetcher);
    const plugin = await load();
    const panel = plugin.panels?.[0];

    expect(
        await Effect.runPromise(plugin.statuses?.[0]?.() ?? Effect.succeed([]))
    ).toEqual([{ label: "Status page", value: "degraded" }]);
    expect(panel).toMatchObject({ title: "Status page", pin: true });
    expect(
        await Effect.runPromise(panel?.render() ?? Effect.succeed([]))
    ).toEqual([
        { kind: "text", text: "The page says: degraded." },
        { kind: "link", label: "Open the status page", href: page },
    ]);
    // The row and the panel shared one request, and a refresh within a minute makes no new one.
    expect(fetcher.mock.calls).toEqual([[`${page}/summary.json`]]);

    vi.setSystemTime(new Date("2026-12-01T10:01:00Z"));
    fetcher.mockResolvedValue(Response.json({ state: "operational" }));
    expect(
        await Effect.runPromise(plugin.statuses?.[0]?.() ?? Effect.succeed([]))
    ).toEqual([{ label: "Status page", value: "operational" }]);
    expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
    ["does not answer", () => Promise.reject(new TypeError("fetch failed"))],
    ["answers an error", async () => new Response(null, { status: 502 })],
    ["answers no JSON", async () => new Response("<html>")],
    ["answers another form", async () => Response.json({ state: 3 })],
])(
    "shows unknown, and still the link, when the page %s",
    async (_name, answer) => {
        vi.stubGlobal("fetch", vi.fn<typeof fetch>(answer));
        const plugin = await load();

        expect(
            await Effect.runPromise(
                plugin.statuses?.[0]?.() ?? Effect.succeed([])
            )
        ).toEqual([{ label: "Status page", value: "unknown" }]);
        expect(
            await Effect.runPromise(
                plugin.panels?.[0]?.render() ?? Effect.succeed([])
            )
        ).toMatchObject([
            { text: "The page says: unknown." },
            { kind: "link", href: page },
        ]);
    }
);
