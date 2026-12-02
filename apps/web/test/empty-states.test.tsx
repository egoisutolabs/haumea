// @vitest-environment jsdom
// Owns checks of the empty places of every view: each one says what will show there and, where there is one, the
// action that makes it happen.
import "./popup-environment";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { WorkDetail } from "@/components/work/detail";
import { Ask } from "@/views/ask";
import { Policy } from "@/views/policy";
import { SettingsView } from "@/views/settings";
import { Work } from "@/views/work";
import {
    bareSettings,
    bareTicket,
    clearClients,
    emptyOverview,
    mount,
    mountAt,
    policyReview,
    policyState,
    routeOf,
    stubApi,
    visibleText,
} from "./support/dashboard";

afterEach(() => {
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
    location.hash = "";
});

it("says what Work will hold, with the action that opens the first piece of work", async () => {
    stubApi({
        "/api/tickets?state=open": [],
        "/api/tickets?state=ended&limit=100": [],
        "/api/overview": emptyOverview(),
    });
    mount(<Work route={routeOf("#work")} />);

    expect(await screen.findByText("No work yet")).toBeTruthy();
    expect(
        screen.getByText(
            /^A piece of work opens when haumea accepts a request or an event\./
        )
    ).toBeTruthy();
    expect(
        screen
            .getAllByRole("link", { name: "New request" })
            .map((link) => link.getAttribute("href"))
    ).toEqual(["#ask", "#ask"]);
});

it("says that a search or a filter matches nothing, what the search reads, and how to clear it", async () => {
    stubApi({
        "/api/tickets?state=open": [],
        "/api/tickets?state=ended&limit=100": [],
        "/api/overview": emptyOverview(),
    });
    mount(<Work route={routeOf("#work?q=zebra")} />);

    expect(await screen.findByText("No work matches")).toBeTruthy();
    expect(
        screen.getByText(
            /Nothing in the open and the ended work fits these filters\. The search reads every piece of work haumea keeps: its title, the request, the person, the Source and its Reports\./
        )
    ).toBeTruthy();
    expect(
        screen
            .getByRole("link", { name: "Clear the search and the filters" })
            .getAttribute("href")
    ).toBe("#work");
});

it("says in each section of the Policy what will show there", async () => {
    stubApi({
        "/api/settings": bareSettings(),
        "/api/policy": policyState(),
        "/api/policy/review": policyReview(),
        "/api/policy/revisions": [],
    });

    const user = userEvent.setup();

    mountAt("#policy", (route) => <Policy route={route} />);

    expect(
        await screen.findByText(
            /^No work rule yet: haumea starts work only on a person's request\./
        )
    ).toBeTruthy();

    // The sections of the editor stay in the page: a look at one keeps what a person typed in another.
    await user.click(screen.getByRole("tab", { name: "People and sources" }));
    await waitFor(() =>
        expect(visibleText()).toMatch(
            /No Source is configured\. Each Source shows here/
        )
    );
    await user.click(screen.getByRole("tab", { name: "Tool permissions" }));
    await waitFor(() =>
        expect(visibleText()).toContain(
            "No tool rule: haumea can call no tool."
        )
    );
    await user.click(screen.getByRole("tab", { name: "Revisions" }));
    expect(
        await screen.findByText(
            /^No revision is saved yet\. Each time the Policy is applied/
        )
    ).toBeTruthy();
});

it("says in each tab of Settings what will show there and the command that adds it", async () => {
    stubApi({
        "/api/settings": bareSettings(),
        "/api/plugins": [],
        "/api/lessons": { lessons: [], limit: 50 },
    });

    const user = userEvent.setup();

    mountAt("#settings", (route) => <SettingsView route={route} />);

    expect(
        await screen.findByText(
            /^No Source is configured, so haumea gets no message\. Add one with/
        )
    ).toBeTruthy();
    expect(
        screen.getAllByText("haumea source add <kind> <id>").length
    ).toBeGreaterThan(0);
    // What haumea may do is not a setting: the page says where it is.
    expect(
        screen.getByRole("link", { name: "Policy" }).getAttribute("href")
    ).toBe("#policy");

    await user.click(screen.getByRole("tab", { name: "Tools 0" }));
    expect(
        await screen.findByText(/^No tool server: haumea can answer/)
    ).toBeTruthy();
    expect(screen.getByText("haumea mcp add <name>")).toBeTruthy();
    expect(
        screen.getByText(/^No tool is loaded\. The tools of each/)
    ).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: "Plugins" }));
    expect(await screen.findByText(/^No plugins are loaded\./)).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: "Prompts" }));
    expect(
        await screen.findByText(/^No prompt is read\. The prompt of the agents/)
    ).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: "Lessons" }));
    // How a Lesson comes to exist, and the place of the rule that allows it.
    expect(
        await screen.findByRole("heading", { name: "No Lesson is kept yet" })
    ).toBeTruthy();
    expect(
        screen.getByText(/A Lesson is one fact an agent keeps from work/)
    ).toBeTruthy();
    expect(screen.getAllByText("lesson:<source>").length).toBeGreaterThan(0);
    expect(
        screen
            .getByRole("link", { name: "Open the tool permissions" })
            .getAttribute("href")
    ).toBe("#policy/tools");
});

it("says in Ask how the first conversation starts", async () => {
    stubApi(
        { "/api/ask": { enabled: true }, "/api/ask/conversations": [] },
        {
            // A model reads the message here, so plain questions are offered.
            "/api/ask/capability": () =>
                Response.json({
                    model: { name: "gpt-5", rules: false },
                    examples: [],
                    tools: [],
                }),
        }
    );
    mount(<Ask id={undefined} />);

    expect(
        await screen.findByText(
            "No conversation yet. Write a message to start the first one; each conversation shows here."
        )
    ).toBeTruthy();
    // The empty conversation offers the first questions as buttons.
    expect(
        await screen.findByRole("button", {
            name: "What are you working on right now?",
        })
    ).toBeTruthy();
});

it("says in each part of a piece of work what will show there", async () => {
    stubApi({ "/api/ticket?id=k-1": bareTicket() });

    const user = userEvent.setup();

    mount(<WorkDetail id="k-1" />);

    // Open work with no Report has no outcome yet: the page does not hold an empty section for it.
    expect(
        await screen.findByText(
            /^The agent has no history yet\. Each message it reads/
        )
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Latest report" })).toBeNull();

    await user.click(
        screen.getByRole("button", {
            name: "Record: messages, attempts and ids",
        })
    );
    expect(
        await screen.findByText(/^No message\. Each message and event/)
    ).toBeTruthy();
    expect(
        screen.getByText(/^No attempt yet\. Each run of an agent/)
    ).toBeTruthy();
});
