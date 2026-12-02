// @vitest-environment jsdom
// Owns the checks of the page of one piece of work as a story: the stops of the story in one line, the trace as a
// tree of spans with the wait for a person as a span of its own and one span selected, a honest time axis for one
// short call, and the keyboard: a work opened with Enter takes the focus at its title, Escape gives it back to its
// row. Also the small truths of the lists: a Failed view, the label of a filter, the palette's Escape, Recovery
// with one row for one thing and a Retry that says what came of it, and Activity that opens on what started
// nothing.
import "./popup-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { WorkDetail } from "@/components/work/detail";
import {
    type ActivityEntry,
    type Span,
    type Stop,
    type TicketRow,
} from "@/lib/api";
import { type RecoveryState } from "@/lib/api/recovery";
import { titleOf } from "@/lib/title";
import { parseRoute } from "@/lib/route";
import { Recovery } from "@/views/overview/recovery";
import { itemTitle, retrySaid } from "@/views/overview/recovery/items";
import { Work } from "@/views/work";
import { Activity } from "@/views/work/activity";
import { closeApps, openApp } from "./support/app";
import {
    NOW,
    bareTicket,
    clearClients,
    mount,
    mountAt,
    stubApi,
    visibleText,
    workingTicket,
} from "./support/dashboard";
import { WIDE } from "@/lib/use-media";

afterEach(() => {
    cleanup();
    clearClients();
    closeApps();
    vi.unstubAllGlobals();
    location.hash = "";
});

const T0 = NOW - 10 * 60_000;

const story: Stop[] = [
    { id: "asked", word: "asked", detail: "Dana · ops", tone: "done", at: T0 },
    {
        id: "judged",
        word: "accepted",
        detail: "a person's request",
        tone: "done",
        at: T0 + 400,
    },
    {
        id: "calls",
        word: "1 call",
        detail: "builds_env",
        tone: "done",
        span: "call:c1",
    },
    {
        id: "waited",
        word: "1 approval, 2 min",
        detail: "Dana",
        tone: "done",
        span: "wait:c1",
    },
    {
        id: "result",
        word: "completed",
        detail: "by the executor",
        tone: "done",
        at: T0 + 125_000,
    },
];

const trace: Span[] = [
    {
        id: "request:m1",
        kind: "request",
        label: "Dana asked",
        text: "read LANG",
        startedAt: T0,
        endedAt: T0 + 125_000,
    },
    {
        id: "turn:1",
        parent: "request:m1",
        kind: "turn",
        label: "Turn 1",
        startedAt: T0,
        endedAt: T0 + 1000,
        inferred: true,
    },
    {
        id: "call:c1",
        parent: "turn:1",
        kind: "call",
        label: "builds_env",
        text: '{"name":"LANG"}',
        state: "done",
        callId: "c1",
        startedAt: T0 + 1000,
        endedAt: T0 + 121_002,
    },
    {
        id: "wait:c1",
        parent: "call:c1",
        kind: "wait",
        label: "waited for a person",
        state: "approve",
        callId: "c1",
        startedAt: T0 + 1000,
        endedAt: T0 + 121_000,
    },
    {
        id: "run:c1",
        parent: "call:c1",
        kind: "run",
        label: "the tool ran",
        state: "done",
        callId: "c1",
        startedAt: T0 + 121_000,
        endedAt: T0 + 121_002,
    },
    {
        id: "report:0:0",
        parent: "request:m1",
        kind: "report",
        label: "The agent reported",
        text: "en_US.UTF-8",
        state: "ready",
        startedAt: T0 + 125_000,
        endedAt: T0 + 125_000,
    },
];

const done: TicketRow = {
    ...workingTicket(),
    id: "k-1",
    title: "Read LANG on the build server",
    open: false,
    waiting: { on: "none", action: "ended completed" },
    ended: {
        by: "executor",
        outcome: "completed",
        at: new Date(T0 + 125_000).toISOString(),
    },
};

const detail = () => ({
    ...bareTicket(done),
    story,
    trace,
    history: [
        {
            role: "assistant",
            parts: [
                {
                    type: "call",
                    id: "c1",
                    name: "builds_env",
                    text: '{"name":"LANG"}',
                },
            ],
        },
        {
            role: "tool",
            parts: [
                {
                    type: "result",
                    id: "c1",
                    name: "builds_env",
                    text: "en_US.UTF-8",
                },
            ],
        },
    ],
    calls: [
        {
            id: "c1",
            tool: "builds_env",
            input: '{"name":"LANG"}',
            output: "en_US.UTF-8",
            state: "done" as const,
            startedAt: T0 + 121_000,
            endedAt: T0 + 121_002,
            rule: { number: 2, pattern: "builds_env", tier: "confirm" },
            approval: {
                id: "k-1:c1",
                state: "approve" as const,
                askedAt: T0 + 1000,
                settledAt: T0 + 121_000,
                by: "Dana",
                claimed: true,
                through: "console",
            },
        },
    ],
});

it("tells the story of the work in one line, each stop a word with its detail, the result as people say it", async () => {
    stubApi({ "/api/ticket?id=k-1": detail(), "/api/needs": [] });
    mountAt("#work/k-1", () => <WorkDetail id="k-1" />);

    const stops = within(
        await screen.findByRole("list", { name: "The story of this work" })
    )
        .getAllByRole("listitem")
        .filter((stop) => stop.hasAttribute("data-stop"));

    expect(stops.map((stop) => stop.getAttribute("data-stop"))).toEqual([
        "asked",
        "judged",
        "calls",
        "waited",
        "result",
    ]);
    expect(stops[3]!.textContent).toContain("1 approval, 2 min");
    expect(stops[3]!.textContent).toContain("Dana");
    // The record's word for who ended the work reads as a person says it.
    expect(stops[4]!.textContent).toContain("completed");
    expect(stops[4]!.textContent).toContain("by the agent");
    // A stop that names a span leads to it in the trace.
    expect(within(stops[3]!).getByRole("link").getAttribute("href")).toBe(
        "#work/k-1?step=c1"
    );
});

it("draws the trace as a tree: the request, its turn, the call, and the wait for a person as a span of its own", async () => {
    const user = userEvent.setup();

    stubApi({ "/api/ticket?id=k-1": detail(), "/api/needs": [] });
    mountAt("#work/k-1", () => <WorkDetail id="k-1" />);

    const tree = await screen.findByRole("treegrid", {
        name: "What happened, on one time axis",
    });

    const rows = () =>
        Array.from(
            tree.querySelectorAll<HTMLElement>("[data-slot=waterfall-row]")
        );

    expect(
        rows().map((row) => [
            row.getAttribute("data-kind"),
            row.getAttribute("data-level"),
        ])
    ).toEqual([
        ["request", "1"],
        ["turn", "2"],
        ["call", "3"],
        ["wait", "4"],
        ["run", "4"],
        ["report", "2"],
    ]);

    const [, turn, call, wait, run] = rows();

    // Each row says its length in figures: the wait is two minutes, the tool ran two milliseconds.
    expect(wait!.textContent).toContain("waited for a person");
    expect(wait!.textContent).toContain("2 min");
    expect(run!.textContent).toContain("2 ms");
    // A model turn has no recorded time: its figure says so.
    expect(turn!.textContent).toContain("about 1.0 s");
    // The axis is honest: the tool's two milliseconds are a sliver where they happened, never a bar across.
    expect(
        Number.parseFloat(run!.style.getPropertyValue("--waterfall-size"))
    ).toBeLessThan(1);
    expect(
        Number.parseFloat(run!.style.getPropertyValue("--waterfall-start"))
    ).toBeGreaterThan(90);
    expect(
        Number.parseFloat(wait!.style.getPropertyValue("--waterfall-size"))
    ).toBeGreaterThan(90);
    // The whole stretch is said in clock times above the tree.
    expect(visibleText()).toMatch(/ to .* · 2 min/);

    // A selected span shows beside the tree: its input and output, the rule, the Approval and who gave it.
    await user.click(call!);
    await waitFor(() => expect(location.hash).toBe("#work/k-1?step=c1"));

    const selected = within(
        await screen.findByRole("complementary", {
            name: "Selected: builds_env",
        })
    );

    expect(selected.getByText('{"name":"LANG"}')).toBeTruthy();
    expect(selected.getByText("en_US.UTF-8")).toBeTruthy();
    expect(
        selected.getByRole("link", { name: "Tool permission 2" })
    ).toBeTruthy();
    expect(
        selected.getByText(
            /^Approved at the dashboard on this machine, by "Dana" \(a name given there, not checked\)/
        )
    ).toBeTruthy();
});

it("moves the focus to the title of a work opened with Enter, and back to its row with Escape", async () => {
    vi.stubGlobal("matchMedia", (query: string) =>
        Object.assign(new EventTarget(), {
            matches: query === WIDE,
            media: query,
        })
    );

    const user = userEvent.setup();

    const waiting: TicketRow = {
        ...workingTicket(),
        id: "k-7",
        title: "Read the build environment",
    };

    stubApi({
        "/api/tickets?state=open": [waiting, workingTicket()],
        "/api/tickets?state=ended": [],
        "/api/ticket?id=k-7": bareTicket(waiting),
        "/api/needs": [],
    });
    mountAt("#work", (route) => <Work route={route} />);

    const list = await screen.findByRole("listbox", { name: "Work" });
    const options = within(list).getAllByRole("option");

    // The list is one tab stop: a row is reached with the arrows, not with a Tab for each.
    await user.keyboard("j");
    expect(document.activeElement).toBe(options[0]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(location.hash).toBe("#work/k-7"));
    await waitFor(() =>
        expect(document.activeElement?.getAttribute("data-slot")).toBe(
            "work-title"
        )
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(location.hash).toBe("#work"));
    await waitFor(() =>
        expect(
            document.activeElement?.querySelector("[data-work=k-7]")
        ).not.toBeNull()
    );
});

it("has a Failed view of the work, and shows the label of a filter whose value is empty", async () => {
    const failedRow: TicketRow = {
        ...workingTicket(),
        id: "k-f",
        title: "Run builds_fail",
        waiting: { on: "person", action: "answer: it failed" },
        reason: {
            kind: "failed-tool",
            group: "failed",
            said: "builds_fail ran and failed: no such job",
            since: NOW - 60_000,
            late: false,
            actions: ["retry", "answer", "stop"],
        },
    };

    const user = userEvent.setup();

    const asked = stubApi(
        {
            "/api/tickets?state=open": [failedRow],
            "/api/tickets?state=ended": [],
            "/api/tickets/facets": {
                sources: ["console", "oncall"],
                people: [
                    { id: "operator", name: "Operator" },
                    { id: "pager", name: "oncall" },
                ],
            },
        },
        {
            "/api/tickets/find?limit=50": () =>
                Response.json({
                    rows: [failedRow],
                    counts: {
                        all: 1,
                        person: 1,
                        worker: 0,
                        event: 0,
                        ended: 0,
                        failed: 1,
                    },
                }),
            "/api/tickets/find?state=failed&limit=50": () =>
                Response.json({
                    rows: [failedRow],
                    counts: {
                        all: 1,
                        person: 1,
                        worker: 0,
                        event: 0,
                        ended: 0,
                        failed: 1,
                    },
                }),
        }
    );

    mountAt("#work", (route) => <Work route={route} />);

    const row = (await screen.findAllByRole("option")).find((option) =>
        option.textContent.includes("Run builds_fail")
    )!;

    // The row calls the failure a failure, with haumea's sentence under the title.
    expect(row.textContent).toContain("Failed");
    expect(row.textContent).toContain(
        "builds_fail ran and failed: no such job"
    );
    expect(row.textContent).not.toContain("Needs a person");
    // "Anyone" is chosen: the filter says so, and not the name of the last person of its list.
    expect(screen.getByRole("combobox", { name: "Asked by" }).textContent).toBe(
        "Anyone"
    );

    await user.click(screen.getByRole("radio", { name: /^Failed/ }));
    await waitFor(() => expect(location.hash).toBe("#work?state=failed"));
    await waitFor(() =>
        expect(asked.map((entry) => entry.path)).toContain(
            "/api/tickets/find?state=failed&limit=50"
        )
    );
});

it("names each page in the title of the browser tab, with how many things need a person", () => {
    expect(titleOf(parseRoute("#work"), 0)).toBe("Work · haumea");
    expect(titleOf(parseRoute("#policy/tools"), undefined)).toBe(
        "Tool permissions · Policy · haumea"
    );
    expect(titleOf(parseRoute("#overview"), 2)).toBe("(2) Overview · haumea");
    expect(titleOf(parseRoute("#work/k-7"), 1)).toBe("(1) Work · haumea");
});

it("closes the palette at the first Escape, also with words in its field", async () => {
    const user = userEvent.setup();

    openApp("#work");
    await screen.findByRole("heading", { name: "Work" });
    await user.keyboard("{Control>}k{/Control}");

    const palette = await screen.findByRole("dialog", {
        name: "Search and go to",
    });

    await user.type(within(palette).getByRole("combobox"), "perm");
    await user.keyboard("{Escape}");
    await waitFor(() =>
        expect(
            screen.queryByRole("dialog", { name: "Search and go to" })
        ).toBeNull()
    );
});

const recovery = (): RecoveryState => ({
    now: NOW,
    queued: [],
    messages: [],
    items: [
        {
            id: "reply:m-1",
            kind: "message",
            state: "pending",
            attempts: 7,
            due: NOW + 5 * 60_000,
            cause: "The destination did not answer: the connection failed. Check that it runs and that its address is right.",
            error: "TypeError: fetch failed",
            ticketId: "k-9",
            title: "Run builds_echo",
            text: "builds_echo answered [1]: disk usage",
            to: { source: "oncall", address: "ops" },
            retry: { kind: "reply", key: "m-1" },
        },
    ],
});

it("shows one unsent message as one row: where it goes, the cause in words, the next try, and what a Retry did", async () => {
    const user = userEvent.setup();

    stubApi(
        { "/api/recovery": recovery() },
        {
            "/api/effect/retry?kind=reply&key=m-1": () =>
                Response.json({
                    done: true,
                    result: "failed",
                    cause: "The destination did not answer: the connection failed.",
                }),
        }
    );
    mount(<Recovery />);

    const list = await screen.findByRole("list", {
        name: "What did not go through",
    });

    const rows = within(list).getAllByRole("listitem");

    expect(rows).toHaveLength(1);
    expect(itemTitle(recovery().items![0]!)).toBe("A message to oncall · ops");

    const text = visibleText(rows[0]!);

    expect(text).toContain("A message to oncall · ops");
    expect(text).toContain(
        "The destination did not answer: the connection failed."
    );
    expect(text).toMatch(/7 failed tries\. Tries again in 5 min, at /);
    // The raw error is one level below, not the first thing a person reads.
    expect(text).not.toContain("TypeError: fetch failed");
    expect(screen.queryByRole("list", { name: "Queued work" })).toBeNull();

    await user.click(
        within(rows[0]!).getByRole("button", {
            name: "Retry a message to oncall · ops",
        })
    );
    expect(
        await within(rows[0]!).findByText(
            /^It failed again\. The destination did not answer/
        )
    ).toBeTruthy();

    expect(retrySaid({ done: true, result: "ran" })).toEqual({
        text: "It went through.",
        failed: false,
    });
    expect(
        retrySaid({ done: false, why: "This item is no longer queued." }).failed
    ).toBe(true);
});

const activity: ActivityEntry[] = [
    {
        id: "a",
        at: NOW - 1000,
        kind: "decision",
        state: "accept",
        title: "call builds_echo {}",
        text: "A person asked.",
        ticketId: "k-1",
        source: "console",
    },
    {
        id: "b",
        at: NOW - 2000,
        kind: "decision",
        state: "ignore",
        title: "Payments build #412 failed",
        text: "No rule matches this event. To add a rule that matches: haumea policy rule add <id> --when source=<source>",
        code: "no_rule_matches",
        policy: "work",
        assessed: "The build failure looks like work.",
        source: "ci",
    },
];

it("opens Activity on what started nothing, with the Overview's row: the reason, the model's remark and the way to the Policy", async () => {
    const user = userEvent.setup();

    stubApi({ "/api/activity": activity });
    mountAt("#work/activity", () => <Activity />);

    const list = await screen.findByRole("list", {
        name: "What reached haumea, and what it decided",
    });

    const rows = within(list).getAllByRole("listitem");

    // The accepted message is one choice away: what haumea decided not to do is what shows first.
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain("Payments build #412 failed");
    expect(
        within(rows[0]!)
            .getByRole("link", { name: "Review Automatic work" })
            .getAttribute("href")
    ).toBe("#policy/work");
    expect(
        within(rows[0]!).getByText(/What the model said:/).textContent
    ).toContain("The build failure looks like work.");
    // The command of the terminal is one level below the reason, and keeps every character.
    await user.click(
        within(rows[0]!).getByRole("button", { name: "In a terminal" })
    );
    await waitFor(() =>
        expect(rows[0]!.textContent).toContain(
            "haumea policy rule add <id> --when source=<source>"
        )
    );

    await user.click(screen.getByRole("radio", { name: /^All/ }));
    await waitFor(() => expect(location.hash).toBe("#work/activity?show=all"));
    await waitFor(() =>
        expect(
            within(
                screen.getByRole("list", {
                    name: "What reached haumea, and what it decided",
                })
            ).getAllByRole("listitem")
        ).toHaveLength(2)
    );
});
