// @vitest-environment jsdom
// Owns checks of panel placement, independent reads and refresh.
import "./popup-environment";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PluginsTab } from "@/views/settings/plugins-tab";
import { PinnedPanels } from "@/views/overview/panels";
import { PluginPanel } from "@/components/plugin-panel";
import type { PluginView } from "@/lib/api/plugins";
import { visibleText } from "./support/dashboard";

const fast = {
    id: "fast",
    title: "Fast",
    pin: true,
    path: "/api/plugin-panel?plugin=0&panel=0",
};

const slow = {
    id: "slow",
    title: "Slow",
    pin: false,
    path: "/api/plugin-panel?plugin=0&panel=1",
};

const plugin: PluginView = {
    name: "queue",
    sources: [],
    tools: [],
    hooks: [],
    commands: [],
    agents: [],
    hasNotes: false,
    status: [{ label: "Legacy", value: "Still here" }],
    panels: [fast, slow],
};

const clients: QueryClient[] = [];

const mount = (view: "settings" | "overview" | "card") => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });

    clients.push(client);
    render(
        <QueryClientProvider client={client}>
            {view === "settings" ? (
                <PluginsTab />
            ) : view === "overview" ? (
                <PinnedPanels />
            ) : (
                <PluginPanel panel={fast} plugin="queue" interval={5000} />
            )}
        </QueryClientProvider>
    );
};

afterEach(() => {
    cleanup();

    for (const client of clients.splice(0)) client.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it("shows all panels beside legacy status while a slow request remains pending", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn((path: string) =>
            path === "/api/plugins"
                ? Promise.resolve(Response.json([plugin]))
                : path === fast.path
                  ? Promise.resolve(
                        Response.json({
                            blocks: [{ kind: "text", text: "Ready" }],
                        })
                    )
                  : new Promise<Response>(() => {})
        )
    );
    mount("settings");
    expect(await screen.findByText("Ready")).toBeTruthy();
    // The slow panel stands with its heading and its skeleton while its request runs.
    expect(screen.getByRole("heading", { name: "Slow" })).toBeTruthy();
    // The panels are a part of their own, after the inventory, each under the name of its plugin.
    const panels = screen.getByRole("region", { name: "Panels" });

    expect(
        within(panels)
            .getAllByRole("region")
            .map((panel) => panel.getAttribute("aria-label"))
    ).toEqual(["Fast", "Slow"]);
    expect(within(panels).getAllByText("from the plugin queue")).toHaveLength(
        2
    );
    expect(
        screen
            .getByRole("region", { name: "Plugins" })
            .compareDocumentPosition(panels) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
});

it("shows and fetches only pinned panels on Overview", async () => {
    const fetcher = vi.fn(async (path: string) =>
        Response.json(
            path === "/api/plugins"
                ? [plugin]
                : { blocks: [{ kind: "text", text: "Ready" }] }
        )
    );

    vi.stubGlobal("fetch", fetcher);
    mount("overview");
    expect(await screen.findByText("Ready")).toBeTruthy();
    expect(screen.getByText("Fast")).toBeTruthy();
    expect(screen.queryByText("Slow")).toBeNull();
    expect(fetcher).not.toHaveBeenCalledWith(slow.path);
});

it.each(["render", "request"])(
    "says that a panel failed for a failed %s, without the plugin's own words, and reads it again on request",
    async (kind) => {
        let fail = true;

        vi.stubGlobal(
            "fetch",
            vi.fn(async () =>
                !fail
                    ? Response.json({
                          blocks: [{ kind: "text", text: "Ready" }],
                      })
                    : kind === "render"
                      ? Response.json({ error: "Panel failed." })
                      : new Response("", { status: 500 })
            )
        );
        mount("card");
        expect((await screen.findByRole("status")).textContent).toContain(
            "Panel failed. The plugin did not give this panel; the cause is in haumea's log."
        );

        fail = false;
        fireEvent.click(screen.getByRole("button", { name: "Read it again" }));
        expect(await screen.findByText("Ready")).toBeTruthy();
        expect(screen.queryByRole("status")).toBeNull();
    }
);

it("says so when a plugin gave a panel nothing to show", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ blocks: [] }))
    );
    mount("card");
    expect(
        await screen.findByText(
            "The plugin gave nothing to show in this panel."
        )
    ).toBeTruthy();
});

it("names the plugin a panel comes from and how long ago it was read", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
            Response.json({ blocks: [{ kind: "text", text: "Ready" }] })
        )
    );
    mount("card");
    await act(() => vi.advanceTimersByTimeAsync(1));

    const panel = screen.getByRole("region", { name: "Fast" });

    expect(visibleText(panel)).toContain("from the plugin queue · read now");
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(visibleText(panel)).toContain(
        "from the plugin queue · read 4 s ago"
    );
    // The numbers are the plugin's own: the hint of the line says so.
    expect(
        Array.from(panel.querySelectorAll("[role=tooltip]")).map(
            (hint) => hint.textContent
        )[0]
    ).toMatch(/Its numbers are the plugin's own, not haumea's\./);
});

it("refreshes a panel at the page's polling interval", async () => {
    vi.useFakeTimers();
    let count = 0;
    vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
            Response.json({
                blocks: [{ kind: "text", text: `Read ${++count}` }],
            })
        )
    );
    mount("card");
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText("Read 1")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(5001));
    expect(screen.getByText("Read 2")).toBeTruthy();
});
