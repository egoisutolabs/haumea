// @vitest-environment jsdom
// Owns checks of what the palette finds of Settings: every tool, plugin and Source by name, each with its
// place, the letters that matched marked, and the address of a Source as an action that copies it.
import "./popup-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { fullSettings } from "./settings-fixture";
import { closeApps, openApp } from "./support/app";

afterEach(() => {
    cleanup();
    closeApps();
    vi.unstubAllGlobals();
});

const plugin = {
    name: "on-call",
    sources: [],
    tools: ["on_call_lookup"],
    hooks: [],
    commands: [],
    agents: [],
    hasNotes: false,
    status: [],
};

const openPalette = async (user: ReturnType<typeof userEvent.setup>) => {
    openApp("#overview", {
        "/api/settings": fullSettings(),
        "/api/plugins": [plugin],
    });
    await screen.findByRole("heading", { name: "Overview" });
    await user.keyboard("{Control>}k{/Control}");

    return screen.findByRole("dialog", { name: "Search and go to" });
};

const options = (palette: HTMLElement): string[] =>
    within(palette)
        .getAllByRole("option")
        .map((option) => option.textContent ?? "");

it("finds a tool by its name, marks what matched, says where it is and opens its row", async () => {
    const user = userEvent.setup();
    const palette = await openPalette(user);

    await user.type(within(palette).getByRole("combobox"), "echo");
    await waitFor(() =>
        expect(options(palette)).toContain("builds_echoSettings › Tools")
    );

    const tool = within(palette).getByRole("option", { name: /builds_echo/ });

    expect(tool.querySelector("mark")?.textContent).toBe("echo");
    // The name stays whole, with its underscore, as code.
    expect(tool.querySelector("[data-slot=crumb]")?.textContent).toBe(
        "Settings › Tools"
    );

    await user.keyboard("{Enter}");
    await waitFor(() =>
        expect(location.hash).toBe("#settings/tools/builds_echo")
    );
});

it("finds every Source and plugin by name, each with its place", async () => {
    const user = userEvent.setup();
    const palette = await openPalette(user);

    await waitFor(() => {
        const all = options(palette);

        for (const expected of [
            "ciwebhookSettings › Sources",
            "consoleconsoleSettings › Sources",
            "on-callSettings › Plugins",
            "on_call_lookupSettings › Tools",
            "todoSettings › Tools",
        ])
            expect(all).toContain(expected);
    });

    await user.click(
        within(palette)
            .getAllByRole("option")
            .find(
                (option) => option.textContent === "on-callSettings › Plugins"
            ) ?? palette
    );
    await waitFor(() =>
        expect(location.hash).toBe("#settings/plugins/on-call")
    );
});

it("copies the address of a Source that receives, as an action of the palette", async () => {
    const copied: string[] = [];
    const user = userEvent.setup();

    Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (text: string) => void copied.push(text) },
    });

    const palette = await openPalette(user);

    await user.type(within(palette).getByRole("combobox"), "webhook url of ci");
    await waitFor(() =>
        expect(options(palette)).toEqual([
            "Copy the webhook URL of ciSettings › Sources",
        ])
    );
    await user.keyboard("{Enter}");

    await waitFor(() =>
        expect(copied).toEqual(["http://127.0.0.1:3978/sources/ci"])
    );
    expect(await screen.findByText("The address of ci is copied")).toBeTruthy();
    // A Source that only answers has no address to copy.
    expect(copied).toHaveLength(1);
});
