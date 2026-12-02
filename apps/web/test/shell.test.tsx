// @vitest-environment jsdom
// Owns checks of the shell and the keyboard: the five destinations, the status line that says on every page
// whether anything needs a person and whether haumea works, the palette that finds every destination and section,
// `?` that lists the shortcuts that exist, the digits and the slash, and Escape that closes each overlay and gives
// the focus back.
import "./popup-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { FIELD_KEYS } from "@/components/shortcuts";
import { needsWords } from "@/components/shell/status-line";
import { DESTINATIONS } from "@/lib/destinations";
import { closeApps, openApp } from "./support/app";
import { healthyOverview, workingTicket } from "./support/dashboard";

afterEach(() => {
    cleanup();
    closeApps();
    vi.unstubAllGlobals();
});

const PALETTE = "Search and go to: a place, a Ticket or a conversation";

it("has five destinations, the Overview first and by default, each a link with its own address", async () => {
    openApp("");

    const nav = await screen.findByRole("navigation", { name: "Destinations" });

    expect(
        within(nav)
            .getAllByRole("link")
            .slice(1)
            .map((link) => [
                link.textContent?.replace(/\d+$/, ""),
                link.getAttribute("href"),
            ])
    ).toEqual([
        ["Overview", "#overview"],
        ["Work", "#work"],
        ["Ask", "#ask"],
        ["Policy", "#policy"],
        ["Settings", "#settings"],
    ]);
    // No address is the Overview: the page that says what needs a person.
    expect(
        within(nav).getByRole("link", { current: "page" }).textContent
    ).toContain("Overview");
    expect(
        await screen.findByRole("heading", { name: "Overview" })
    ).toBeTruthy();
});

it("says on every page whether anything needs a person and whether haumea works", async () => {
    const waits = {
        ...workingTicket(),
        waiting: { on: "person" as const, action: "confirm the result" },
    };

    openApp("#settings", {
        "/api/overview": {
            ...healthyOverview(),
            needsPerson: [{ kind: "ticket", ...waits }],
            decisions: [{ row: waits }],
        },
    });

    const user = userEvent.setup();

    const need = await screen.findByRole("link", {
        name: "1 needs your decision",
    });

    const health = screen.getByRole("link", { name: "1 agent working" });

    expect(
        screen
            .getByText("haumea is healthy. 1 agent works on a Ticket now.")
            .getAttribute("role")
    ).toBe("tooltip");
    expect(health.getAttribute("href")).toBe("#overview");
    // The same number is beside the Overview in the navigation: one piece of work counts one time.
    expect(screen.getByLabelText("1 needs a decision").textContent).toBe("1");

    await user.click(need);
    await waitFor(() => expect(location.hash).toBe("#overview"));

    const attention = await screen.findByRole("region", {
        name: "Needs your decision",
    });

    await waitFor(() => expect(document.activeElement).toBe(attention));

    expect(needsWords(0)).toBe("Nothing needs you");
    expect(needsWords(3)).toBe("3 need your decision");
    expect(needsWords(undefined)).toBe("Reading…");
});

it("finds every destination, every section of each, the main actions and the work in the palette", async () => {
    const user = userEvent.setup();

    openApp("#overview");
    await user.click(await screen.findByRole("button", { name: PALETTE }));

    const palette = await screen.findByRole("dialog", {
        name: "Search and go to",
    });

    const names = within(palette)
        .getAllByRole("option")
        .map((option) => option.textContent ?? "");

    for (const [index, destination] of DESTINATIONS.entries()) {
        expect(names).toContain(
            `${destination.label}${destination.does}${index + 1}`
        );

        for (const section of destination.sections)
            expect(names).toContain(`${destination.label}${section.label}`);
    }

    for (const action of [
        "New request",
        "Retry the paused work",
        "Show the keyboard shortcuts?",
        "Theme: as the system",
    ])
        expect(names).toContain(action);

    expect(
        names.some((name) => name.startsWith("Check why build 12 failed"))
    ).toBe(true);

    // A word of a section finds it, also a word a person would use for it.
    await user.type(within(palette).getByRole("combobox"), "permissions");
    await waitFor(() =>
        expect(
            within(palette)
                .getAllByRole("option")
                .map((option) => option.textContent)
        ).toContain("PolicyTool permissions")
    );
    await user.keyboard("{Enter}");

    await waitFor(() => expect(location.hash).toBe("#policy/tools"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("opens the palette with Ctrl and K, closes it on Escape and gives focus back to what had it", async () => {
    const user = userEvent.setup();

    openApp("#overview");

    const trigger = await screen.findByRole("button", { name: PALETTE });

    trigger.focus();
    await user.keyboard("{Control>}k{/Control}");

    const palette = await screen.findByRole("dialog", {
        name: "Search and go to",
    });

    await waitFor(() =>
        expect(document.activeElement).toBe(
            within(palette).getByRole("combobox")
        )
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
});

it("lists the shortcuts that exist when a person presses ?, and not while they type", async () => {
    const user = userEvent.setup();

    openApp("#work");

    const search = await screen.findByRole("textbox", {
        name: "Search the work",
    });

    await user.type(search, "?");
    expect(screen.queryByRole("dialog")).toBeNull();

    search.blur();
    await user.keyboard("?");

    const list = await screen.findByRole("dialog", {
        name: "Keyboard shortcuts",
    });

    for (const destination of DESTINATIONS)
        expect(list.textContent).toContain(`Go to ${destination.label}`);

    for (const line of [
        "Search and go to a place, a Ticket or a conversation",
        "Show this list",
        "Search the work (where a list has a search)",
        ...FIELD_KEYS.map((row) => row.does),
    ])
        expect(list.textContent).toContain(line);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("goes to a destination with its digit and puts the cursor in the search of a list with a slash", async () => {
    const user = userEvent.setup();

    openApp("#work");

    const search = await screen.findByRole("textbox", {
        name: "Search the work",
    });

    await user.keyboard("/");
    expect(document.activeElement).toBe(search);
    // The slash went to the shortcut, not into the field.
    expect(search.getAttribute("value") ?? "").toBe("");

    search.blur();
    await user.keyboard("4");
    await waitFor(() => expect(location.hash).toBe("#policy"));
    await user.keyboard("1");
    await waitFor(() => expect(location.hash).toBe("#overview"));
});

it("closes a piece of work on Escape and comes back to the list with its filters", async () => {
    const user = userEvent.setup();

    openApp("#work/k-1?state=worker");

    await screen.findByRole("heading", { name: "Check why build 12 failed" });
    await user.keyboard("{Escape}");

    await waitFor(() => expect(location.hash).toBe("#work?state=worker"));
});
