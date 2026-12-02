// @vitest-environment jsdom
// Owns checks of the list of Work: haumea itself searches the open and the ended work, a page at a time, and the
// address is the one state of the list: its search, its filters and its page. A saved view is such an address
// under a name; the keys move through the rows; a phone gets the state as one select.
import "./popup-environment";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "@/components/ui/toast";
import type { TicketRow } from "@/lib/api";
import { PHONE, WIDE } from "@/lib/use-media";
import { Work } from "@/views/work";
import { filtersOf, findQueryOf } from "@/views/work/filters";
import {
    NOW,
    bareTicket,
    clearClients,
    mountAt,
    routeOf,
    stubApi,
    workingTicket,
} from "./support/dashboard";

afterEach(() => {
    act(() => toast.dismiss());
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
    localStorage.clear();
    location.hash = "";
});

/** A screen on which the media queries `matching` hold. */
const screenOf = (...matching: string[]) =>
    vi.stubGlobal("matchMedia", (query: string) =>
        Object.assign(new EventTarget(), {
            matches: matching.includes(query),
            media: query,
        })
    );

const at = (agoMs: number) => new Date(NOW - agoMs).toISOString();

const waiting: TicketRow = {
    ...workingTicket(),
    id: "k-7",
    title: "Read the build environment",
    waiting: { on: "person", action: "approve builds_env (name=HOME)" },
};

const ended = (index: number): TicketRow => ({
    ...workingTicket(),
    id: `e-${index}`,
    title: `Ended work ${index}`,
    actor: index % 2 === 0 ? "Ada" : "Jenkins",
    source: index % 2 === 0 ? "console" : "ci",
    open: false,
    waiting: { on: "none", action: "" },
    ended: {
        by: "executor",
        outcome: index === 3 ? "failed" : "completed",
        at: at(60_000 * (index + 1)),
    },
});

const lists = (count: number) => ({
    "/api/tickets?state=open": [workingTicket(), waiting],
    "/api/tickets?state=ended": Array.from({ length: count }, (_, index) =>
        ended(index)
    ),
});

const rowsShown = () =>
    within(screen.getByRole("listbox", { name: "Work" })).getAllByRole(
        "option"
    );

it("asks haumea for the search of the address, and shows the open work first by who must act", async () => {
    const asked = stubApi(lists(4));

    mountAt("#work", (route) => <Work route={route} />);

    await screen.findByRole("listbox", { name: "Work" });

    const rows = rowsShown();

    expect(rows).toHaveLength(6);
    // What needs a person stands first, then what an agent works on, then the ended work, newest first.
    expect(rows[0]!.textContent).toContain("Needs a person");
    expect(rows[0]!.textContent).toContain("Read the build environment");
    expect(rows[1]!.textContent).toContain("Agent works");
    expect(rows[2]!.textContent).toContain("Ended work 0");
    // The plain list asks for one page, and no filter.
    expect(asked.map((entry) => entry.path)).toContain(
        "/api/tickets/find?limit=50"
    );
    expect(screen.getByText("All 6 shown.")).toBeTruthy();
    // The counts are haumea's, of the whole search.
    expect(
        screen.getByRole("radio", { name: /^Needs a person/ }).textContent
    ).toBe("Needs a person 1");
    expect(screen.getByRole("radio", { name: /^Ended/ }).textContent).toBe(
        "Ended 4"
    );
});

it("turns every filter of the address into the query of the search", () => {
    const now = Date.parse("2026-12-01T10:00:30.000Z");

    expect(
        findQueryOf(
            filtersOf(
                routeOf(
                    "#work?q=payments+deploy&state=ended&outcome=failed&source=ci&person=jenkins&since=7d&after=c1.c2"
                ).query
            ),
            now
        )
    ).toEqual({
        q: "payments deploy",
        state: "ended",
        outcome: "failed",
        source: "ci",
        person: "jenkins",
        // Seven days before the minute of the page: the same search for a whole minute.
        since: Date.parse("2026-11-24T10:00:00.000Z"),
        cursor: "c2",
        limit: 50,
    });
    // An outcome belongs to ended work: another state does not carry it.
    expect(
        findQueryOf(filtersOf(routeOf("#work?outcome=failed").query), now)
    ).toMatchObject({ state: undefined, outcome: "" });
});

it("narrows by state, outcome, Source and person from the page, each in the address", async () => {
    const asked = stubApi(lists(6));
    const user = userEvent.setup();

    mountAt("#work", (route) => <Work route={route} />);
    await screen.findByRole("listbox", { name: "Work" });

    await user.click(screen.getByRole("radio", { name: /^Ended/ }));
    await waitFor(() => expect(location.hash).toBe("#work?state=ended"));
    await waitFor(() => expect(rowsShown()).toHaveLength(6));

    // The outcome shows with the ended work only.
    await user.click(screen.getByRole("combobox", { name: "Outcome" }));
    await user.click(await screen.findByRole("option", { name: "failed" }));
    await waitFor(() =>
        expect(location.hash).toBe("#work?state=ended&outcome=failed")
    );
    await waitFor(() => expect(rowsShown()).toHaveLength(1));
    expect(rowsShown()[0]!.textContent).toContain("Ended work 3");

    // Who asked, from the people the records have.
    await user.click(screen.getByRole("combobox", { name: "Asked by" }));
    await user.click(await screen.findByRole("option", { name: "Ada" }));
    await waitFor(() =>
        expect(location.hash).toBe(
            "#work?state=ended&outcome=failed&person=Ada"
        )
    );
    expect(
        await screen.findByRole("heading", { name: "No work matches" })
    ).toBeTruthy();
    expect(asked.at(-1)?.path).toBe(
        "/api/tickets/find?state=ended&outcome=failed&person=Ada&limit=50"
    );

    expect(
        screen
            .getByRole("link", { name: "Clear the search and the filters" })
            .getAttribute("href")
    ).toBe("#work");
});

it("pages through ended work beyond the first page with the cursors haumea gives, each page a link", async () => {
    stubApi(lists(120));

    const user = userEvent.setup();

    mountAt("#work?state=ended", (route) => <Work route={route} />);
    await screen.findByRole("listbox", { name: "Work" });

    expect(rowsShown()).toHaveLength(50);
    expect(screen.getByText("1–50 of 120, newest first.")).toBeTruthy();

    const older = screen.getByRole("link", { name: "Older" });

    // The next page is a link: a middle click opens it in a new tab.
    expect(older.getAttribute("href")).toBe("#work?state=ended&after=50");
    // The first page has no page before it.
    expect(
        screen
            .getByRole("navigation", { name: "Pages of the list" })
            .querySelector("[data-disabled]")?.textContent
    ).toContain("Newer");

    await user.click(older);
    await waitFor(() =>
        expect(location.hash).toBe("#work?state=ended&after=50")
    );
    await screen.findByText("51–100 of 120, newest first.");
    expect(rowsShown()[0]!.textContent).toContain("Ended work 50");

    await user.click(screen.getByRole("link", { name: "Older" }));
    await screen.findByText("101–120 of 120, newest first.");
    expect(location.hash).toBe("#work?state=ended&after=50.100");

    // The way back takes the last cursor away.
    expect(
        screen.getByRole("link", { name: "Newer" }).getAttribute("href")
    ).toBe("#work?state=ended&after=50");

    // A new search starts at the first page again.
    await user.type(
        screen.getByRole("textbox", { name: "Search the work" }),
        "9"
    );
    await waitFor(() => expect(location.hash).toBe("#work?state=ended&q=9"));
});

it("opens a view that comes with the page, and keeps the filters of the list under a name of the person's own", async () => {
    stubApi(lists(4));

    const user = userEvent.setup();

    mountAt("#work?source=ci&since=24h", (route) => <Work route={route} />);
    await screen.findByRole("listbox", { name: "Work" });

    await user.click(screen.getByRole("button", { name: "Saved views" }));

    // The two views every person has are links.
    expect(
        (
            await screen.findByRole("menuitem", { name: "Needs me" })
        ).getAttribute("href")
    ).toBe("#work?state=person");
    expect(
        screen
            .getByRole("menuitem", { name: "Failed this week" })
            .getAttribute("href")
    ).toBe("#work?state=ended&outcome=failed&since=7d");

    await user.click(
        screen.getByRole("menuitem", { name: "Save these filters as a view…" })
    );
    await user.type(
        await screen.findByRole("textbox", { name: "Name of the view" }),
        "CI of today"
    );
    await user.click(screen.getByRole("button", { name: "Save the view" }));

    expect(
        await screen.findByText("The view CI of today is saved")
    ).toBeTruthy();
    // The view is kept in this browser, as the filters of an address.
    expect(JSON.parse(localStorage.getItem("haumea.views.work") ?? "")).toEqual(
        [{ name: "CI of today", query: { source: "ci", since: "24h" } }]
    );

    await user.click(screen.getByRole("button", { name: "Saved views" }));
    expect(
        (
            await screen.findByRole("menuitem", { name: "CI of today" })
        ).getAttribute("href")
    ).toBe("#work?source=ci&since=24h");

    await user.click(
        screen.getByRole("menuitem", { name: "Remove CI of today" })
    );
    await waitFor(() =>
        expect(localStorage.getItem("haumea.views.work")).toBe("[]")
    );
});

it("moves through the rows with j and k and the arrows: the row takes the focus where the list stands alone", async () => {
    stubApi(lists(2));

    const user = userEvent.setup();

    mountAt("#work", (route) => <Work route={route} />);
    await screen.findByRole("listbox", { name: "Work" });

    // A row is one option of the list, and a link: it takes the focus itself.
    const linkOf = (index: number) => rowsShown()[index]!;

    await user.keyboard("j");
    expect(document.activeElement).toBe(linkOf(0));

    await user.keyboard("j");
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(linkOf(2));

    await user.keyboard("k");
    expect(document.activeElement).toBe(linkOf(1));

    await user.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}");
    expect(document.activeElement).toBe(linkOf(0));
    // The address did not change: the keys only move, and Enter on the row opens it.
    expect(location.hash).toBe("#work");

    // In the search field a letter is a letter.
    await user.type(
        screen.getByRole("textbox", { name: "Search the work" }),
        "j"
    );
    await waitFor(() => expect(location.hash).toBe("#work?q=j"));
});

it("lets the detail follow the keys beside the list on a wide screen, and opens the full page with Enter", async () => {
    screenOf(WIDE);
    stubApi({
        ...lists(2),
        "/api/ticket?id=k-7": bareTicket(waiting),
        "/api/ticket?id=k-1": bareTicket(),
        "/api/ticket?id=e-0": bareTicket(ended(0)),
    });

    const user = userEvent.setup();

    mountAt("#work/k-7?state=all", (route) => <Work route={route} />);
    await screen.findByRole("listbox", { name: "Work" });
    await screen.findByRole("complementary", { name: "The selected work" });

    await user.keyboard("j");
    await waitFor(() => expect(location.hash).toBe("#work/k-1?state=all"));

    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(location.hash).toBe("#work/e-0?state=all"));

    await user.keyboard("k");
    await waitFor(() => expect(location.hash).toBe("#work/k-1?state=all"));

    await user.keyboard("{Enter}");
    await waitFor(() =>
        expect(location.hash).toBe("#work/k-1?state=all&view=page")
    );
});

it("shows the state filter as one select on a phone, so no choice is off the screen", async () => {
    screenOf(PHONE);
    stubApi(lists(3));

    const user = userEvent.setup();

    mountAt("#work", (route) => <Work route={route} />);
    await screen.findByRole("listbox", { name: "Work" });

    expect(screen.queryByRole("radiogroup", { name: "State" })).toBeNull();

    const state = screen.getByRole("combobox", { name: "State" });

    expect(state.textContent).toContain("All · 5");
    expect(state.className).toContain("w-full");

    await user.click(state);
    await user.click(
        await screen.findByRole("option", { name: "Needs a person · 1" })
    );
    await waitFor(() => expect(location.hash).toBe("#work?state=person"));
    await waitFor(() => expect(rowsShown()).toHaveLength(1));
});

it("says what could not be read when the search fails with a sentence of haumea", async () => {
    stubApi(
        {},
        {
            "/api/tickets/find?state=ended&limit=50": () =>
                Response.json(
                    { error: "The query's cursor is not one this list gave." },
                    { status: 400 }
                ),
        }
    );

    mountAt("#work?state=ended", (route) => <Work route={route} />);

    expect(
        await screen.findByText(
            "Could not read the work. The query's cursor is not one this list gave."
        )
    ).toBeTruthy();
});
