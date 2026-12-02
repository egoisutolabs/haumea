// @vitest-environment jsdom
// Owns checks of the Sources, Models and limits, and Prompts tabs of Settings: what each row says, where a value
// comes from, and what a person can copy.
import "./popup-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { SettingsView } from "@/views/settings";
import { fullSettings } from "./settings-fixture";
import {
    type Bodies,
    clearClients,
    deadAssessorOverview,
    healthyOverview,
    mountAt,
    noUsage,
    stubApi,
    visibleText,
} from "./support/dashboard";

afterEach(() => {
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
    location.hash = "";
});

const open = (hash: string, bodies: Bodies = {}) => {
    stubApi({
        "/api/settings": fullSettings(),
        "/api/overview": healthyOverview(),
        "/api/usage": noUsage(),
        ...bodies,
    });

    return mountAt(hash, (route) => <SettingsView route={route} />);
};

/** A clipboard that records, put in place after `userEvent.setup` put its own. */
const clipboard = (): string[] => {
    const copied: string[] = [];

    Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (text: string) => void copied.push(text) },
    });

    return copied;
};

it("shows each Source as a row: what it does, where it receives, who may use it, and copies its address", async () => {
    const user = userEvent.setup();
    const copied = clipboard();

    open("#settings/sources");

    const sources = await screen.findByRole("list", { name: "Sources" });
    const rows = within(sources).getAllByRole("listitem");

    expect(
        rows.map((row) => row.querySelector("[data-slot=state]")?.textContent)
    ).toEqual([
        "answers only",
        "receives",
        // A Source the Policy does not name gets every message ignored: the row says it, in the accent.
        "ignored",
    ]);
    expect(visibleText(rows[1] ?? sources)).toContain(
        "Receives at /sources/ci · last message 5 min ago"
    );
    expect(visibleText(rows[1] ?? sources)).toContain("0 people");
    expect(visibleText(rows[1] ?? sources)).toContain("2 machines");
    expect(visibleText(rows[2] ?? sources)).toContain(
        "Not in the Policy: every message is ignored."
    );

    await user.click(
        screen.getByRole("button", { name: "Copy the address of ci" })
    );
    expect(copied).toEqual(["http://127.0.0.1:3978/sources/ci"]);
    // Copying is no opening: the address stays the tab's.
    expect(location.hash).toBe("#settings/sources");
});

it("opens a Source on its address, the people of the Policy, its last error and its settings with each secret named", async () => {
    open("#settings/sources/ci");

    const text = await waitFor(() => {
        const list = document.querySelector('dl[aria-label="Settings of ci"]');

        if (list === null) throw new Error("The settings are not shown yet.");

        return list.textContent ?? "";
    });

    expect(text).toContain("secretenv:CI_SECRET");
    expect(text).toContain(
        "A secret, and it is set. Change it with haumea secret set CI_SECRET"
    );
    expect(text).toContain("thread{thread}");
    expect(screen.getByText("http://127.0.0.1:3978/sources/ci")).toBeTruthy();
    expect(
        screen.getByText(/Give the provider the public address/)
    ).toBeTruthy();
    expect(
        screen.getByText(/0 people may ask, 2 machines may send events\./)
    ).toBeTruthy();
    expect(
        screen
            .getByRole("link", { name: "People and sources" })
            .getAttribute("href")
    ).toBe("#policy/people");
    expect(screen.getByText("The destination answered HTTP 503")).toBeTruthy();
    expect(
        screen.getByRole("link", { name: "Recovery" }).getAttribute("href")
    ).toBe("#overview/recovery");
});

it("says where each value of Models and limits comes from, and how to change it", async () => {
    const user = userEvent.setup();
    const copied = clipboard();

    open("#settings/models");

    const limits = await waitFor(() => {
        const found = document.querySelector(
            'dl[aria-label="Limits of the agents"]'
        );

        if (found === null) throw new Error("no limits");

        return found;
    });

    const text = limits.textContent ?? "";

    expect(text).toContain("agents.maxWorkers");
    // Where a value comes from is one word in its own column, not a sentence under every line.
    expect(text).toContain("default");
    expect(text).not.toContain(
        "haumea's default: the config file does not set it"
    );
    expect(text).toContain("agents.maxTurns");
    expect(text).toContain("the file");
    // The endpoint comes from a secret: the line names it and the command that sets it.
    expect(
        document.querySelector("[data-slot=endpoint-origin]")?.textContent
    ).toContain("secret LITELLM_URL");
    expect(
        screen.getByText(/set its key in the config file, or its secret/)
    ).toBeTruthy();

    await user.click(
        screen.getByRole("button", {
            name: "Copy the config key agents.maxWorkers",
        })
    );
    await user.click(
        screen.getByRole("button", {
            name: "Copy the command that sets LITELLM_URL",
        })
    );
    expect(copied).toEqual([
        "agents.maxWorkers",
        "haumea secret set LITELLM_URL",
    ]);
});

it("shows the agents that work now against their limit, and each model's health and failed requests as meters", async () => {
    open("#settings/models", {
        "/api/overview": {
            ...deadAssessorOverview(),
            counts: { open: 1, person: 0, worker: 1, event: 0, ended: 4 },
        },
        "/api/usage": {
            ...noUsage(),
            models: {
                "gpt-work": {
                    calls: 12,
                    failed: 3,
                    inputTokens: 4000,
                    cachedTokens: 0,
                    outputTokens: 900,
                },
            },
        },
    });

    const working = await screen.findByRole("meter", { name: "Working now" });

    expect(working.getAttribute("aria-valuenow")).toBe("1");
    expect(working.getAttribute("aria-valuemax")).toBe("2");

    const failed = await screen.findByRole("meter", {
        name: "Failed requests since the start",
    });

    expect(failed.getAttribute("aria-valuenow")).toBe("3");
    expect(failed.getAttribute("aria-valuemax")).toBe("12");

    const models = visibleText(screen.getByRole("list", { name: "Models" }));

    // The model that judges does not answer: its row says so, with the cause as it was reported.
    expect(models).toContain("failing");
    expect(models).toContain("works");
    expect(models).toContain("No request since haumea started.");
});

it("keeps a long prompt closed, opens it at its address and copies its whole text", async () => {
    const user = userEvent.setup();
    const copied = clipboard();

    open("#settings/prompts");

    const line = await screen.findByRole("button", {
        name: "Read the Worker prompt",
    });

    expect(line.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText(/^2 lines, \d+ characters$/)).toBeTruthy();
    expect(
        screen.getAllByText("/opt/haumea/prompts/worker.md").length
    ).toBeGreaterThan(0);
    expect(screen.getByText(/a change needs a new start/)).toBeTruthy();

    await user.click(line);
    await waitFor(() => expect(location.hash).toBe("#settings/prompts/worker"));
    expect(
        await screen.findByText("You maintain the team's services.", {
            exact: false,
        })
    ).toBeTruthy();

    await user.click(
        screen.getByRole("button", { name: "Copy the Worker prompt" })
    );
    expect(copied).toEqual([
        "You maintain the team's services.\nCheck each claim.",
    ]);
});
