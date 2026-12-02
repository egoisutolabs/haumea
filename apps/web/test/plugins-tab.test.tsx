// @vitest-environment jsdom
// Owns checks of the Plugins tab, its fetch path, and its plain text rendering.
import "./popup-environment";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
    cleanup,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginView } from "@/lib/api/plugins";
import { SettingsView } from "@/views/settings";
import { PluginsTab } from "@/views/settings/plugins-tab";
import { Toaster } from "@/components/ui/toast";
import { parseRoute } from "@/lib/route";

const clients: QueryClient[] = [];

const mount = (settings = false) => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });

    clients.push(client);
    client.setQueryData(["settings"], {
        file: "config.json",
        sources: [],
        tools: [],
        prompts: [],
    });
    render(
        <QueryClientProvider client={client}>
            {settings ? (
                <SettingsView route={parseRoute("#settings/plugins")} />
            ) : (
                <PluginsTab />
            )}
        </QueryClientProvider>
    );
};

afterEach(() => {
    cleanup();
    location.hash = "";

    for (const client of clients.splice(0)) client.clear();
    vi.unstubAllGlobals();
});

const bare = {
    sources: [],
    tools: [],
    hooks: [],
    commands: [],
    agents: [],
    hasNotes: false,
    status: [],
};

/** The facts of a `dl` by its label: each name with the texts of its values. */
const facts = (label: string): [string, string[]][] =>
    Array.from(
        document.querySelectorAll(`dl[aria-label="${label}"] > div`)
    ).map((row) => [
        row.querySelector("dt")?.textContent ?? "",
        Array.from(row.querySelectorAll("dd > span > *, dd > code")).map(
            (name) => name.textContent ?? ""
        ),
    ]);

const queue: PluginView = {
    name: "queue",
    origin: "/home/ada/.config/haumea/plugins/queue.mjs",
    originShort: "…/plugins/queue.mjs",
    sources: ["queue-source"],
    tools: ["queue_read"],
    hooks: ["activity", "toolCall"],
    commands: ["queue-check"],
    skills: ["queue-runbook"],
    agents: ["status-reader"],
    models: ["local-llm"],
    hasNotes: true,
    hasStart: true,
    status: [
        { label: "Queue depth", value: "3" },
        { label: "Notice", value: "<script>alert(1)</script>" },
    ],
    panels: [
        { id: "depth", title: "Queue depth by hour", pin: false, path: "/p" },
        { id: "pinned", title: "Queue now", pin: true, path: "/q" },
    ],
    trust: { state: "trusted", mode: "required" },
    dataDir: "/home/ada/.config/haumea/state/plugins/queue",
    dataDirShort: "…/state/plugins/queue",
    settings: {
        given: [
            { name: "url", value: "https://queue.example" },
            { name: "key", value: "env:QUEUE_KEY", env: "QUEUE_KEY" },
        ],
        notGiven: [
            { name: "region", required: true },
            { name: "limit", required: false },
        ],
        faults: ["`pluginSettings.queue.region` is missing."],
    },
};

it("opens Plugins beside Sources and Tools and shows the inventory as rows: name, origin, what each adds, its trust", async () => {
    const fetcher = vi.fn(async (path: string) =>
        path === "/api/plugins"
            ? Response.json([
                  queue,
                  {
                      ...bare,
                      name: "rota",
                      trust: { state: "unchecked", mode: "off" },
                  },
              ] satisfies PluginView[])
            : new Response("", { status: 503 })
    );

    vi.stubGlobal("fetch", fetcher);
    const user = userEvent.setup();
    mount(true);
    // A count is the design system's: small digits beside the name, never brackets.
    expect(screen.getByRole("tab", { name: "Sources 0" })).toBeTruthy();
    expect(
        screen
            .getByRole("tab", { name: "Tools 0" })
            .querySelector("[data-slot=count]")?.textContent
    ).toBe("0");
    await user.click(screen.getByRole("tab", { name: "Plugins" }));

    const rows = within(
        await screen.findByRole("list", { name: "Your plugins" })
    ).getAllByRole("listitem");

    // A plugin whose settings do not fit says so in its state; one whose files nobody checked says that.
    expect(
        rows.map((row) => row.querySelector("[data-slot=state]")?.textContent)
    ).toEqual(["has faults", "not checked"]);
    expect(rows[0]?.textContent).toContain(
        "1 Source kind, 1 tool, 2 hooks, 1 command, 1 skill, 1 helper agent, 1 model, 2 panels, notes for the agents, status rows, a step at start"
    );
    expect(rows[1]?.textContent).toContain("It adds nothing to haumea.");

    // The origin is short on the row; the whole path is its hint.
    expect(
        within(rows[0] ?? document.body).getByText("…/plugins/queue.mjs")
    ).toBeTruthy();
    expect(
        within(rows[0] ?? document.body)
            .getByText("/home/ada/.config/haumea/plugins/queue.mjs")
            .getAttribute("role")
    ).toBe("tooltip");

    expect(document.querySelector("script")).toBeNull();
    expect(fetcher).toHaveBeenCalledWith("/api/plugins");
});

it("opens a plugin on each part by name with where it shows, its faults in full, its files, trust and settings", async () => {
    const copied: string[] = [];

    vi.stubGlobal(
        "fetch",
        vi.fn(async (path: string) =>
            path === "/api/plugins"
                ? Response.json([queue])
                : new Response("", { status: 503 })
        )
    );
    const user = userEvent.setup();

    Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (text: string) => void copied.push(text) },
    });
    mount();

    await screen.findByRole("list", { name: "Your plugins" });
    await user.click(
        document.querySelector("[data-slot=accordion-trigger]") ?? document.body
    );

    await waitFor(() =>
        expect(facts("Parts of queue").map(([label]) => label)).toEqual([
            "Source kinds",
            "Tools",
            "Hooks",
            "Commands",
            "Skills",
            "Helper agents",
            "Models",
            "Panels",
            "Also has",
        ])
    );
    // A tool opens its row in Tools; a pinned panel is on the Overview; a command is the line to run.
    expect(
        screen.getByRole("link", { name: "queue_read" }).getAttribute("href")
    ).toBe("#settings/tools/queue_read");
    expect(
        screen
            .getByRole("link", { name: "pinned on the Overview" })
            .getAttribute("href")
    ).toBe("#overview");
    await user.click(
        screen.getByRole("button", { name: "Copy the command of queue-check" })
    );
    expect(copied).toEqual(["haumea queue-check"]);

    // The fault is whole, and the settings say what is set and what is missing. A secret is its variable.
    expect(
        screen.getByText("`pluginSettings.queue.region` is missing.")
    ).toBeTruthy();

    const settings =
        document.querySelector('dl[aria-label="Settings of queue"]')
            ?.textContent ?? "";

    expect(settings).toContain("keyenv:QUEUE_KEY");
    expect(settings).toContain("regionmissing: the plugin needs it");
    expect(settings).toContain("limitnot set: the plugin's default holds");
    expect(
        screen.getByText(
            "A person accepted its files, and haumea loaded exactly those."
        )
    ).toBeTruthy();
    expect(screen.getByText("…/state/plugins/queue")).toBeTruthy();

    for (const text of ["Queue depth", "3", "<script>alert(1)</script>"])
        expect(screen.getAllByText(text).length).toBeGreaterThan(0);
});

it("puts the operator's own plugins first and the bundled ones in one closed group", async () => {
    const source = (name: string): PluginView => ({
        ...bare,
        name,
        origin: `@haumea/${name}`,
        bundled: true,
        sources: [name],
    });

    vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
            Response.json([
                source("teams"),
                source("datadog"),
                source("webhook"),
                source("github"),
                { ...bare, name: "rota", tools: ["rota_read"] },
            ])
        )
    );
    const user = userEvent.setup();
    mount();

    const group = await screen.findByRole("button", {
        name: "4 Source plugins that come with haumea: teams, datadog, webhook, github",
    });

    // Only the operator's own plugin is a row until the group opens.
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(
        screen
            .getByRole("list", { name: "Your plugins" })
            .compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
        screen.getByText("1 of your own · 4 that come with haumea")
    ).toBeTruthy();

    await user.click(group);

    const bundled = await screen.findByRole("list", {
        name: "Plugins that come with haumea",
    });

    expect(within(bundled).getAllByRole("listitem")).toHaveLength(4);
    expect(bundled.textContent).toContain("comes with haumea");
    expect(bundled.textContent).toContain("1 Source kind");
});

it("says what a plugin is and how to add one when none is loaded", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json([]))
    );
    mount();
    expect(await screen.findByText(/^No plugins are loaded\./)).toBeTruthy();
    expect(screen.getByText("haumea plugin new <name>")).toBeTruthy();
    expect(
        screen.getByText("haumea plugin add <file or package>")
    ).toBeTruthy();
});

it("shows a read failure with Retry instead of claiming no plugins are loaded", async () => {
    let fail = true;

    vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
            fail ? new Response("", { status: 503 }) : Response.json([])
        )
    );
    const user = userEvent.setup();
    mount();
    expect((await screen.findByRole("alert")).textContent).toContain(
        "Could not read the plugins. haumea does not answer. Check that it still runs."
    );
    expect(screen.queryByText(/No plugins are loaded/)).toBeNull();

    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/^No plugins are loaded\./)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
});

it("shows the config file on its own line, short, with the whole path one hover away and a copy button", async () => {
    const copied: string[] = [];

    vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json([]))
    );

    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });

    clients.push(client);

    const file =
        "/Users/ada/Library/Application Support/work/teams/platform/haumea/haumea.json";

    client.setQueryData(["settings"], {
        file,
        fileShort:
            "~/Library/Application Support/work/teams/platform/haumea/haumea.json",
        sources: [],
        tools: [],
        prompts: [],
    });

    const user = userEvent.setup();

    // After `setup`, which puts its own clipboard in place.
    Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
            writeText: async (text: string) => void copied.push(text),
        },
    });
    render(
        <QueryClientProvider client={client}>
            <SettingsView route={parseRoute("#settings")} />
            <Toaster />
        </QueryClientProvider>
    );

    // The page says where the values come from, without the path in the sentence.
    expect(
        screen.getByText(/^How haumea is set up, as it runs now\./)
    ).toBeTruthy();

    const short = screen.getByText(
        "~/Library/Application Support/work/teams/platform/haumea/haumea.json"
    );

    expect(short.className).toContain("truncate");
    expect(short.parentElement?.className).toContain("font-mono");
    expect(screen.getByText(file).getAttribute("role")).toBe("tooltip");

    await user.click(
        screen.getByRole("button", { name: `Copy the path ${file}` })
    );
    expect(copied).toEqual([file]);
    // The button says in place that the copy worked.
    await waitFor(() =>
        expect(
            screen
                .getByRole("button", { name: `Copy the path ${file}` })
                .hasAttribute("data-copied")
        ).toBe(true)
    );
});
