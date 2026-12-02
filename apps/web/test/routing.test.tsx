// @vitest-environment jsdom
// Owns checks of the address: every selection, tab, filter and search is in it and comes back after a reload; an
// older link keeps its meaning; an address that cannot be read, and a view that fails, never blank the page.
import "./popup-environment";
import {
    cleanup,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ShellBoundary, ViewBoundary } from "@/components/shell/error-boundary";
import { href, hrefOf, parseRoute } from "@/lib/route";
import { closeApps, openApp } from "./support/app";
import { NOW, bareTicket, workingTicket } from "./support/dashboard";

afterEach(() => {
    cleanup();
    closeApps();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("reads the destination, the parts and the filters of an address, and writes the same address back", () => {
    expect(parseRoute("")).toEqual({
        view: "overview",
        path: [],
        query: {},
        invalid: false,
    });
    expect(
        parseRoute("#work/k-console%3Aabc%2F1?state=ended&q=build%2012")
    ).toEqual({
        view: "work",
        path: ["k-console:abc/1"],
        query: { state: "ended", q: "build 12" },
        invalid: false,
    });
    expect(
        hrefOf({
            view: "work",
            path: ["k-console:abc/1"],
            query: {
                state: "ended",
                q: "build 12",
                source: undefined,
                since: "",
            },
        })
    ).toBe("#work/k-console%3Aabc%2F1?state=ended&q=build+12");
    expect(
        parseRoute(hrefOf({ view: "work", query: { q: "a&b=c" } })).query
    ).toEqual({
        q: "a&b=c",
    });
    expect(href("policy", "tools")).toBe("#policy/tools");
});

it("keeps the meaning of the links of the older dashboard", () => {
    // A Ticket was `#tickets/<id>`, and the queues a view of their own.
    expect(parseRoute("#tickets/k-1")).toMatchObject({
        view: "work",
        path: ["k-1"],
        invalid: false,
    });
    expect(parseRoute("#tickets")).toMatchObject({ view: "work", path: [] });
    expect(parseRoute("#queues")).toMatchObject({
        view: "overview",
        path: ["recovery"],
    });
    expect(parseRoute("#ask/c1")).toMatchObject({ view: "ask", path: ["c1"] });
});

it("answers an address that cannot be read as invalid, and never throws", () => {
    for (const hash of [
        "#tickets/%E0%A4%A",
        "#work/%",
        "#nowhere",
        "#Overview",
    ])
        expect(parseRoute(hash), hash).toMatchObject({
            view: "overview",
            invalid: true,
        });
});

it("shows a block with the way on for a malformed link, with the navigation still there", async () => {
    const failures = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

    openApp("#tickets/%E0%A4%A");

    expect(
        await screen.findByRole("heading", {
            name: "This link does not lead anywhere",
        })
    ).toBeTruthy();
    expect(
        screen
            .getByRole("link", { name: "Go to the Overview" })
            .getAttribute("href")
    ).toBe("#overview");
    expect(
        within(
            screen.getByRole("navigation", { name: "Destinations" })
        ).getByRole("link", { name: /^Work/ })
    ).toBeTruthy();
    expect(failures).not.toHaveBeenCalled();
});

it("keeps the failure of one view inside that view, and draws the view again at a new address", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const Broken = (): never => {
        throw new Error("a view failed");
    };

    location.hash = "#work/k-1";

    const { rerender } = render(
        <ViewBoundary at="#work/k-1">
            <Broken />
        </ViewBoundary>
    );

    expect(
        screen.getByRole("heading", { name: "This page could not be shown" })
    ).toBeTruthy();
    expect(
        screen.getByRole("button", { name: "Load the page again" })
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("a view failed");

    rerender(
        <ViewBoundary at="#overview">
            <p>The Overview</p>
        </ViewBoundary>
    );

    expect(await screen.findByText("The Overview")).toBeTruthy();
});

it("keeps the navigation and the page when the Overview's answer is not the Overview's shape", async () => {
    const failures = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

    // Another program behind the same address, or a proxy's page: JSON that is no Overview.
    openApp("#work", {
        "/api/overview": JSON.parse('{"hello":"world"}'),
    });

    // The shell stands, and says that haumea gave no answer it can read; the view of the address is drawn.
    expect(
        within(
            await screen.findByRole("navigation", { name: "Destinations" })
        ).getByRole("link", { name: /^Work/ })
    ).toBeTruthy();
    expect(await screen.findByRole("listbox", { name: "Work" })).toBeTruthy();
    expect(
        screen.queryByRole("heading", {
            name: "The dashboard could not be shown",
        })
    ).toBeNull();
    expect(failures).not.toHaveBeenCalled();
});

it("shows a plain page with the destinations when the shell itself cannot be drawn", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const Broken = (): never => {
        throw new Error("the shell failed");
    };

    render(
        <ShellBoundary>
            <Broken />
        </ShellBoundary>
    );

    expect(
        screen.getByRole("heading", {
            name: "The dashboard could not be shown",
        })
    ).toBeTruthy();
    expect(
        screen.getByRole("button", { name: "Load the page again" })
    ).toBeTruthy();
    expect(
        screen.getAllByRole("link").map((link) => link.getAttribute("href"))
    ).toEqual(["#overview", "#work", "#ask", "#policy", "#settings"]);
    expect(document.body.textContent).not.toContain("the shell failed");
});

const ended = {
    ...workingTicket(),
    id: "k-2",
    title: "Restart the worker",
    source: "teams",
    open: false,
    waiting: { on: "none" as const, action: "" },
    ended: {
        by: "executor",
        outcome: "completed",
        at: new Date(NOW - 60_000).toISOString(),
    },
};

const work = {
    "/api/tickets?state=open": [{ ...workingTicket(), source: "console" }],
    "/api/tickets?state=ended&limit=100": [ended],
    "/api/ticket?id=k-2": bareTicket(ended),
};

it("shows the same list after a reload: the search, the state and the Source come from the address", async () => {
    openApp("#work?state=ended&q=restart&source=teams", work);

    const search = await screen.findByRole("textbox", {
        name: "Search the work",
    });

    expect(search.getAttribute("value")).toBe("restart");
    expect(
        screen
            .getByRole("radio", { name: /^Ended/ })
            .getAttribute("aria-checked")
    ).toBe("true");

    const list = await screen.findByRole("listbox", { name: "Work" });

    expect(within(list).getAllByRole("option")).toHaveLength(1);
    expect(within(list).getByText("Restart the worker")).toBeTruthy();
});

it("puts a search, a filter and an opened piece of work into the address, and keeps the list's filters on the way back", async () => {
    const user = userEvent.setup();

    openApp("#work", work);

    const search = await screen.findByRole("textbox", {
        name: "Search the work",
    });

    // The default list is the open and the ended work together: a search needs no hidden scope.
    await waitFor(() =>
        expect(
            within(screen.getByRole("listbox", { name: "Work" })).getAllByRole(
                "option"
            )
        ).toHaveLength(2)
    );

    await user.type(search, "worker");
    await waitFor(() => expect(location.hash).toBe("#work?q=worker"));

    await user.click(screen.getByRole("radio", { name: /^Ended/ }));
    await waitFor(() =>
        expect(location.hash).toBe("#work?q=worker&state=ended")
    );

    await user.click(
        screen.getByRole("option", { name: /Restart the worker/ })
    );
    await waitFor(() =>
        expect(location.hash).toBe("#work/k-2?q=worker&state=ended")
    );

    expect(
        await screen.findByRole("heading", { name: "Restart the worker" })
    ).toBeTruthy();
    expect(
        screen.getByRole("link", { name: "Work" }).getAttribute("href")
    ).toBe("#work?q=worker&state=ended");

    // Escape in the search clears it, and the address follows.
    location.hash = "#work?q=worker";

    const again = await screen.findByRole("textbox", {
        name: "Search the work",
    });

    again.focus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(location.hash).toBe("#work"));
});

it("opens the work of an older Ticket link", async () => {
    openApp("#tickets/k-2", work);

    expect(
        await screen.findByRole("heading", { name: "Restart the worker" })
    ).toBeTruthy();
});

it("shows the same tab after a reload, in Settings, in Policy and in the Overview", async () => {
    const user = userEvent.setup();

    openApp("#settings/plugins");

    expect(
        (await screen.findByRole("tab", { name: "Plugins" })).getAttribute(
            "aria-selected"
        )
    ).toBe("true");

    await user.click(screen.getByRole("tab", { name: "Models and limits" }));
    await waitFor(() => expect(location.hash).toBe("#settings/models"));

    cleanup();
    closeApps();
    openApp("#policy/tools");

    expect(
        (
            await screen.findByRole("tab", { name: "Tool permissions" })
        ).getAttribute("aria-selected")
    ).toBe("true");

    cleanup();
    closeApps();
    openApp("#queues");

    expect(
        (await screen.findByRole("radio", { name: "Recovery" })).getAttribute(
            "aria-checked"
        )
    ).toBe("true");
    expect(
        await screen.findByRole("region", { name: "Queued work" })
    ).toBeTruthy();
});
