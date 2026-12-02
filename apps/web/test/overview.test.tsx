// @vitest-environment jsdom
// Owns checks of the Overview, the operator's inbox: a piece of work that needs a decision shows one time with
// its action in place, what failed shows with its cause and its recovery, each piece of work is one row of the
// recent outcomes, a message that started no work says why and links to the Policy section that decides it; and
// what the page shows with no work at all, on its first read, and when the read fails.
import "./popup-environment";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "@/components/ui/toast";
import type { Health, Outcome, Overview as OverviewAnswer } from "@/lib/api";
import type { PluginView } from "@/lib/api/plugins";
import { decisionsOf } from "@/lib/api/overview";
import { Overview } from "@/views/overview";
import { healthCause, healthTitle } from "@/views/overview/trouble";
import {
    type Bodies,
    DEAD_MODEL,
    NOW,
    clearClients,
    deadAssessorOverview,
    emptyOverview,
    failed,
    healthyOverview,
    mount,
    noUsage,
    routeOf,
    someUsage,
    stubApi,
    visibleText,
    workingTicket,
} from "./support/dashboard";

afterEach(() => {
    act(() => toast.dismiss());
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
});

/** One piece of work with its request, its Report and its end, and one event that started nothing. */
const outcomes: Outcome[] = [
    {
        id: "d-ci:1",
        at: NOW - 20_000,
        kind: "message",
        family: "decision",
        state: "ignore",
        title: "Payments build failed on main",
        text: "No enabled rule of the Policy lets haumea start work from this event by itself.",
        actor: "jenkins",
        source: "ci",
        triggerId: "ci:1",
        code: "no_enabled_rule",
        policy: "work",
        assessed: "The build failure looks like work.",
    },
    {
        id: "k-9",
        at: NOW - 60_000,
        kind: "work",
        family: "ended",
        state: "completed",
        title: "Check why build 12 failed",
        text: "The cart test times out. on_call_lookup answered [1]: Alice.",
        actor: "ada",
        source: "teams",
        ticketId: "k-9",
    },
];

const unjudged: Outcome[] = [
    {
        id: "d-3",
        at: NOW - 60_000,
        kind: "message",
        family: "decision",
        state: "unavailable",
        title: "Can you restart the worker?",
        text: "The model endpoint http://127.0.0.1:4000 did not answer. The message was not judged, and haumea does not judge it again by itself.",
        actor: "ada",
        source: "teams",
        triggerId: "t-3",
    },
];

const pinned: PluginView[] = [
    {
        name: "queue",
        sources: [],
        tools: [],
        hooks: [],
        commands: [],
        agents: [],
        hasNotes: false,
        status: [],
        panels: [
            {
                id: "depth",
                title: "Queue depth",
                pin: true,
                path: "/api/plugin-panel?plugin=0&panel=0",
            },
        ],
    },
];

/** A Ticket that waits for an Approval that was asked in the conversation `c1` of Ask. */
const waiting = () => ({
    ...workingTicket(),
    id: "k-7",
    title: "Read the build environment",
    waiting: {
        on: "person" as const,
        action: "approve builds_env (name=HOME)",
    },
});

const needsApproval = (): OverviewAnswer => ({
    ...healthyOverview(),
    needsPerson: [{ kind: "ticket", ...waiting() }],
    approvals: [
        {
            id: "ap-1",
            ticketId: "k-7",
            tool: "builds_env",
            summary: "name=HOME",
        },
    ],
    decisions: [
        {
            row: waiting(),
            approval: {
                id: "ap-1",
                ticketId: "k-7",
                tool: "builds_env",
                summary: "name=HOME",
                conversation: "c1",
                elsewhere: [],
            },
        },
    ],
    counts: { open: 1, person: 1, worker: 0, event: 0, ended: 4 },
});

const base = (overview: OverviewAnswer, rows: Outcome[] = []): Bodies => ({
    "/api/overview": overview,
    "/api/tickets?state=open": [],
    "/api/outcomes": rows,
    "/api/usage": noUsage(),
    "/api/plugins": [],
});

/** Render the Overview and wait until every part has its answer. */
const show = async (bodies: Bodies, hash = "#overview") => {
    const asked = stubApi(bodies);

    mount(<Overview route={routeOf(hash)} />);
    await screen.findByRole("region", { name: "Needs your decision" });
    await waitFor(() =>
        expect(document.querySelector("[aria-busy=true]")).toBeNull()
    );

    return asked;
};

it("shows a piece of work that waits for an Approval one time, with Approve and Deny in place", async () => {
    const asked = await show(base(needsApproval()));
    const user = userEvent.setup();

    // One Ticket and its one Approval are one decision, not two.
    expect(decisionsOf(needsApproval())).toHaveLength(1);

    const section = screen.getByRole("region", { name: "Needs your decision" });

    const list = within(section).getByRole("list", {
        name: "Work that needs a decision",
    });

    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("Read the build environment")).toBeTruthy();
    expect(within(list).getByText("builds_env").tagName).toBe("CODE");

    await user.click(within(list).getByRole("button", { name: "Approve" }));

    await waitFor(() =>
        expect(asked.filter((entry) => entry.method === "POST")).toEqual([
            { path: "/api/ask/approval?id=c1", method: "POST" },
        ])
    );
    // The work stands above: it is not a second row of the recent outcomes.
    expect(
        within(
            screen.getByRole("region", { name: "Recent outcomes" })
        ).queryByText("Read the build environment")
    ).toBeNull();
});

it("counts work for an older haumea that answers no list of decisions: each Ticket one time", () => {
    const { decisions: _none, ...older } = needsApproval();

    expect(
        decisionsOf({ ...older, uncertain: [waiting()] }).map(
            (needed) => needed.row.id
        )
    ).toEqual(["k-7"]);
});

it("reads as healthy, with the work in progress, one row for each piece of work and the usage one step below", async () => {
    await show({
        ...base(healthyOverview(), outcomes),
        "/api/tickets?state=open": [workingTicket()],
        "/api/usage": someUsage(),
    });

    const text = visibleText();

    expect(text).toContain("Healthy. 1 agent works now. Running for 3 h.");
    expect(text).toContain("Nothing needs you now.");
    // The page says "nothing failed" nowhere: a section that is empty is not there, so it cannot stand
    // beside work that did fail.
    expect(text).not.toContain("Nothing failed");
    expect(
        screen.queryByRole("region", { name: "Failed or stuck" })
    ).toBeNull();
    expect(text).toContain("All 10 parts work");

    const working = screen.getByRole("list", {
        name: "Work that agents do now",
    });

    expect(within(working).getByText("Check why build 12 failed")).toBeTruthy();

    const recent = screen.getByRole("list", { name: "Recent outcomes" });
    const rows = within(recent).getAllByRole("listitem");

    expect(rows).toHaveLength(2);
    // The work is one row with its latest state, and a link to it.
    expect(within(rows[1]!).getByText("completed")).toBeTruthy();
    expect(within(rows[1]!).getByRole("link").getAttribute("href")).toBe(
        "#work/k-9"
    );
    // A tool's name keeps its underscores: it is code, never Markdown.
    expect(within(rows[1]!).getByText("on_call_lookup").tagName).toBe("CODE");
});

it("says why an ignored event started no work, what the model said, and links to the Policy section that decides it", async () => {
    await show(base(healthyOverview(), outcomes));

    const [row] = within(
        screen.getByRole("list", { name: "Recent outcomes" })
    ).getAllByRole("listitem");

    expect(within(row!).getByText("ignored")).toBeTruthy();

    const reason = within(row!).getByText(
        /^No enabled rule of the Policy lets haumea start work/
    );

    // The reason is the content of the row: it is not cut.
    expect(reason.closest(".truncate")).toBeNull();
    expect(
        within(row!).getByText(/What the model said:/).textContent
    ).toContain("The build failure looks like work.");
    expect(
        within(row!)
            .getByRole("link", { name: "Review Automatic work" })
            .getAttribute("href")
    ).toBe("#policy/work");
    expect(visibleText()).not.toContain("no_enabled_rule");
});

it("says first what does not work and what it means, when the judging model does not answer", async () => {
    await show(base(deadAssessorOverview(), unjudged));

    const text = visibleText();

    expect(text).toContain(
        "Needs attention: the model that judges requests does not answer."
    );

    const trouble = screen.getByRole("list", {
        name: "What failed or is stuck",
    });

    expect(
        within(trouble).getByText(
            /^The model that judges requests does not answer \(since 2 min ago\)/
        )
    ).toBeTruthy();

    const cause = within(trouble).getByText(DEAD_MODEL);

    // The cause and the action are one long line: the page must not cut it.
    expect(cause.className).not.toContain("truncate");
    expect(
        within(trouble).getByText(
            "New messages are not judged until this model answers."
        )
    ).toBeTruthy();
    expect(text).toContain("1 of 10 parts does not work");
    expect(text).toContain("not judged");
});

it("names a tool server, a failing queue and a part that stopped in a person's words, and keeps a raw failure off the page", () => {
    const down: Health = {
        state: "degraded",
        detail: DEAD_MODEL,
        since: NOW - 60_000,
    };

    expect(healthTitle("tools: builds", down)).toMatch(
        /^The tool server builds is not connected \(since/
    );
    expect(healthTitle("effect retries", down)).toMatch(
        /^Queued work keeps failing/
    );
    expect(healthTitle("something new", down)).toMatch(
        /^Something new does not work/
    );
    expect(healthCause(down)).toBe(DEAD_MODEL);
    expect(
        healthCause({
            state: "error",
            detail: "failed: Error: SQLITE_BUSY at Object.run (store.ts:12)",
            since: NOW,
        })
    ).toMatch(/starts this part again by itself/);
});

it("offers Judge again on a message that was not judged, sends one request for two presses, and says the result", async () => {
    let answer: (response: Response) => void = () => undefined;

    const asked = stubApi(base(deadAssessorOverview(), unjudged), {
        "/api/trigger/reevaluate?id=t-3": () =>
            new Promise<Response>((resolve) => {
                answer = resolve;
            }),
    });

    const user = userEvent.setup();

    mount(<Overview route={routeOf("#overview")} />);

    const button = await screen.findByRole("button", { name: "Judge again" });

    await user.dblClick(button);

    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(true));
    expect(asked.filter((entry) => entry.method === "POST")).toEqual([
        { path: "/api/trigger/reevaluate?id=t-3", method: "POST" },
    ]);

    answer(Response.json({ done: true }));

    expect(
        await screen.findByText("haumea judges the message again")
    ).toBeTruthy();
});

it("says in a notice why Judge again did nothing when haumea is gone", async () => {
    stubApi(base(deadAssessorOverview(), unjudged), {
        "/api/trigger/reevaluate?id=t-3": () =>
            Promise.reject(new TypeError("gone")),
    });

    const user = userEvent.setup();

    mount(<Overview route={routeOf("#overview")} />);
    await user.click(
        await screen.findByRole("button", { name: "Judge again" })
    );

    expect(
        await screen.findByText(
            "haumea does not answer. Check that it still runs."
        )
    ).toBeTruthy();
});

it("offers the recovery of paused work on the inbox, and each item with its state and error in Recovery", async () => {
    const stuck: OverviewAnswer = {
        ...healthyOverview(),
        effects: {
            reply: { waiting: 0, failing: 0, parked: 1, lastError: "HTTP 503" },
        },
        stuckMessages: [
            {
                message: {
                    id: "m-1",
                    channel: { source: "ci", address: "builds" },
                    text: "Build report for payments",
                    purpose: "report",
                    ticketId: "k-9",
                },
                state: "parked",
                attempts: 5,
                error: "The destination answered HTTP 503",
            },
        ],
    };

    const bodies: Bodies = {
        ...base(stuck),
        "/api/effects": [
            {
                kind: "reply",
                key: "k-9:report",
                attempts: 5,
                due: Number.MAX_SAFE_INTEGER,
                error: "The destination answered HTTP 503",
            },
            {
                kind: "launch",
                key: "k-10",
                attempts: 0,
                due: NOW - 10,
                error: "",
            },
        ],
        "/api/messages": stuck.stuckMessages,
    };

    await show(bodies);

    const trouble = screen.getByRole("list", {
        name: "What failed or is stuck",
    });

    // One thing to recover is said one time: an older haumea, which does not count them, gives the sum
    // of its queues.
    expect(within(trouble).getByText("2 to recover")).toBeTruthy();
    expect(
        within(trouble).getByRole("button", { name: "Retry 1 paused item" })
    ).toBeTruthy();
    expect(
        within(trouble)
            .getByRole("link", { name: "Open Recovery" })
            .getAttribute("href")
    ).toBe("#overview/recovery");

    cleanup();
    clearClients();

    const asked = stubApi(bodies);
    const user = userEvent.setup();

    mount(<Overview route={routeOf("#overview/recovery")} />);

    const queued = await screen.findByRole("list", { name: "Queued work" });
    const text = visibleText(queued);

    // The kind and the state are words of a person; the technical kind is one hover away.
    expect(text).toContain("paused");
    expect(text).toContain("Send a message");
    expect(text).toContain("5 failed tries");
    expect(text).toContain("The destination answered HTTP 503");
    expect(text).toContain("waits");
    expect(text).toContain("Start an agent");
    expect(text).not.toContain("parked");
    expect(
        Array.from(queued.querySelectorAll("[role=tooltip]")).map(
            (hint) => hint.textContent
        )
    ).toContain("Kind: reply");

    const messages = await screen.findByRole("list", {
        name: "Messages that did not go out",
    });

    // A message of a piece of work opens that work.
    expect(within(messages).getByRole("link").getAttribute("href")).toBe(
        "#work/k-9"
    );

    await user.click(
        screen.getByRole("button", { name: "Retry 1 paused item" })
    );

    await waitFor(() =>
        expect(
            asked.some((entry) => entry.path === "/api/effects/unpark")
        ).toBe(true)
    );
});

it("says in each place what will show there, when haumea has no work and no part yet", async () => {
    await show({
        ...base(emptyOverview()),
        "/api/effects": [],
        "/api/messages": [],
    });

    const text = visibleText();

    expect(text).toContain("Starting. No part has reported yet.");
    expect(text).toContain(
        "Nothing needs you now. A tool call that wants an Approval, a question of an agent and work that failed show here, with their answer."
    );
    expect(text).not.toContain("Nothing failed");
    expect(text).toContain(
        "Nothing else yet. Each piece of work shows here with its outcome, and each message that started no work with the reason. Ask haumea something"
    );
    expect(text).toContain(
        "No part has reported yet. Each background part of haumea, each model and each tool server shows here when it starts."
    );
    expect(
        screen
            .getByRole("link", { name: "Ask haumea something" })
            .getAttribute("href")
    ).toBe("#ask");
    // The primary action of the page.
    expect(
        screen.getByRole("link", { name: "New request" }).getAttribute("href")
    ).toBe("#ask");

    cleanup();
    clearClients();
    stubApi({
        ...base(emptyOverview()),
        "/api/effects": [],
        "/api/messages": [],
    });
    mount(<Overview route={routeOf("#overview/recovery")} />);

    await waitFor(() =>
        expect(visibleText()).toContain(
            "Nothing waits. Work that haumea still owes, such as a message to send or an agent to start, shows here with the work it is for, its failed tries, its error and when it runs next. A paused item gets a Retry."
        )
    );
    expect(visibleText()).toContain(
        "Every message went out. A message that a Source could not send shows here with the work it is for, the error and its next try."
    );
});

it("puts the plugin panels last, each under the name of its plugin and how fresh it is", async () => {
    await show({
        ...base(healthyOverview(), outcomes),
        "/api/plugins": pinned,
        "/api/plugin-panel?plugin=0&panel=0": {
            blocks: [
                { kind: "rows", rows: [{ label: "Waiting", value: "3" }] },
            ],
        },
    });

    const panel = await screen.findByRole("region", { name: "Queue depth" });

    await waitFor(() =>
        expect(within(panel).getByText("Waiting")).toBeTruthy()
    );
    // A panel's number is the plugin's own count, not haumea's: the panel says whose it is.
    expect(visibleText(panel)).toMatch(/from the plugin queue · read /);

    const regions = screen
        .getAllByRole("region")
        .map((region) => region.getAttribute("aria-label"));

    expect(regions.indexOf("Needs your decision")).toBeLessThan(
        regions.indexOf("Recent outcomes")
    );
    expect(regions.indexOf("Recent outcomes")).toBeLessThan(
        regions.indexOf("System")
    );
    expect(regions.indexOf("System")).toBeLessThan(
        regions.indexOf("From plugins")
    );
});

it("shows a skeleton while its first read runs", () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(() => new Promise<Response>(() => undefined))
    );
    mount(<Overview route={routeOf("#overview")} />);

    expect(screen.getByLabelText("Reading the Overview")).toBeTruthy();
    expect(document.querySelector("[data-slot=skeleton]")).not.toBeNull();
});

it("shows one line with Retry when haumea fails the read, and the page after a Retry that works", async () => {
    let answers = false;

    stubApi(base(emptyOverview()), {
        "/api/overview": () =>
            answers ? Response.json(emptyOverview()) : failed(),
    });

    const user = userEvent.setup();

    mount(<Overview route={routeOf("#overview")} />);

    const alert = (
        await screen.findByText(
            "Could not read the Overview. haumea could not answer this request. The cause is in its log."
        )
    ).closest<HTMLElement>("[role=alert]")!;

    answers = true;
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(
        await screen.findByRole("region", { name: "Needs your decision" })
    ).toBeTruthy();
});
