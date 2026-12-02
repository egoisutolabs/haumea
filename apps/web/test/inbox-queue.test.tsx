// @vitest-environment jsdom
// Owns the checks of the operator's inbox as a queue: what failed is called failed and stands first, a decision
// that waits too long is marked late, the counts of the page, the status line and the navigation agree, an
// Approval shows what a person needs to judge it, the keys move and answer, a denial takes a reason, and a first
// setup leads with its three steps.
import "./popup-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { type Overview as OverviewAnswer } from "@/lib/api";
import {
    type InboxItem,
    type SetupStep,
    type WaitReason,
} from "@/lib/api/inbox";
import { inboxOf } from "@/lib/api/overview";
import { setClaimedName } from "@/lib/identity";
import { inboxSentence } from "@/lib/words/reasons";
import { shellStatus } from "@/lib/words/health";
import { Overview } from "@/views/overview";
import { answers, closeApps, openApp } from "./support/app";
import {
    type Bodies,
    NOW,
    clearClients,
    healthyBoard,
    healthyOverview,
    mount,
    noUsage,
    routeOf,
    stubApi,
    visibleText,
    workingTicket,
} from "./support/dashboard";

afterEach(() => {
    cleanup();
    clearClients();
    closeApps();
    setClaimedName("");
});

const reason = (
    kind: WaitReason["kind"],
    group: WaitReason["group"],
    minutes: number,
    more: Partial<WaitReason> = {}
): WaitReason => ({
    kind,
    group,
    said: `${kind} said.`,
    since: NOW - minutes * 60_000,
    late: group === "late",
    actions: [],
    ...more,
});

const row = (id: string, title: string) => ({
    ...workingTicket(),
    id,
    title,
    waiting: { on: "person" as const, action: "answer: it" },
});

const approval = (id: string, name: string): InboxItem => ({
    id,
    type: "work",
    title: `Run builds_env (name=${name})`,
    actor: "Dana",
    source: "ops",
    row: row(id, `Run builds_env (name=${name})`),
    reason: reason(
        "approval",
        name === "HOME" ? "late" : "decision",
        name === "HOME" ? 22 : 2,
        {
            said: "The agent wants to run builds_env and asks first.",
            actions: ["approve", "deny"],
            tool: "builds_env",
        }
    ),
    need: {
        kind: "approval",
        key: `ap-${id}`,
        ticketId: id,
        title: `Run builds_env (name=${name})`,
        conversation: "c1",
        elsewhere: [],
        approval: {
            id: `ap-${id}`,
            ticketId: id,
            tool: "builds_env",
            summary: `name=${name}`,
            conversation: "c1",
            elsewhere: [],
            description: "Answers one environment variable of the server.",
            readOnly: false,
            args: JSON.stringify({ name, note: "x".repeat(300) }),
            why: "I need the locale to read the build log.",
            rule: { number: 2, pattern: "builds_env", tier: "confirm" },
            askedBy: { name: "Dana", source: "ops", explicit: true },
        },
    },
});

const failed: InboxItem = {
    id: "k-fail",
    type: "work",
    title: "Run builds_fail",
    row: row("k-fail", "Run builds_fail"),
    reason: reason("failed-tool", "failed", 1, {
        said: "builds_fail ran and failed: no such job",
        actions: ["retry", "answer", "stop"],
        tool: "builds_fail",
    }),
    need: {
        kind: "question",
        key: "k-fail:q",
        ticketId: "k-fail",
        title: "Run builds_fail",
        conversation: "c2",
        elsewhere: [],
        text: "builds_fail did not run, or it failed: no such job",
        failed: false,
        at: new Date(NOW).toISOString(),
        reason: reason("failed-tool", "failed", 1, {
            said: "builds_fail ran and failed: no such job",
            actions: ["retry", "answer", "stop"],
            tool: "builds_fail",
        }),
    },
};

const night = (
    items: InboxItem[],
    more: Partial<OverviewAnswer> = {}
): OverviewAnswer => ({
    ...healthyOverview(),
    counts: {
        open: items.length,
        person: items.length,
        worker: 0,
        event: 0,
        ended: 4,
    },
    inbox: {
        items,
        counts: {
            failed: items.filter((item) => item.reason.group === "failed")
                .length,
            decisions: items.filter((item) => item.reason.group !== "failed")
                .length,
            late: items.filter((item) => item.reason.late).length,
            total: items.length,
        },
    },
    ...more,
});

const base = (overview: OverviewAnswer): Bodies => ({
    "/api/overview": overview,
    "/api/tickets?state=open": [],
    "/api/outcomes": [],
    "/api/usage": noUsage(),
    "/api/plugins": [],
    "/api/needs": [],
});

const show = async (overview: OverviewAnswer) => {
    const asked = stubApi(base(overview));

    mount(<Overview route={routeOf("#overview")} />);

    return {
        asked,
        list: await screen.findByRole("list", {
            name: "Work that needs a decision",
        }),
    };
};

const entries = (list: HTMLElement) =>
    Array.from(list.querySelectorAll<HTMLElement>("[data-slot=inbox-entry]"));

it("calls failed work failed, puts it first, marks a late decision, and never says that nothing failed", async () => {
    const { list } = await show(
        night([failed, approval("k-home", "HOME"), approval("k-lang", "LANG")])
    );

    expect(
        entries(list).map((entry) => entry.getAttribute("data-kind"))
    ).toEqual(["failed-tool", "approval", "approval"]);

    const text = visibleText();

    // The failure reads as haumea's sentence, with its actions; it is no "question of the agent".
    expect(text).toContain("builds_fail ran and failed: no such job");
    expect(text).not.toContain("The agent stopped and asks");
    expect(text).not.toContain("Nothing failed");
    expect(
        within(entries(list)[0]!).getByRole("button", { name: /Run it again/ })
    ).toBeTruthy();
    expect(
        within(entries(list)[0]!).getByRole("button", { name: /Stop the work/ })
    ).toBeTruthy();
    // The one that waits 22 minutes says so, as a late one.
    expect(entries(list)[1]!.querySelector("[data-late]")?.textContent).toMatch(
        /^waits 22 min, late$/
    );
    expect(entries(list)[2]!.querySelector("[data-late]")).toBeNull();
    // The headline and the header of the page say both truths with the same counts.
    expect(text).toContain("3 things need you");
    expect(text).toContain(
        "1 failed · 2 need your decision (1 late). Healthy."
    );
});

it("says the same counts on the status line and in the navigation, and never 'idle' beside work that waits", async () => {
    const overview = night([failed, approval("k-home", "HOME")]);

    openApp("#policy", {
        ...answers(),
        "/api/overview": overview,
        "/api/needs": [],
    });

    const line = await screen.findByText(
        "1 failed · 1 needs your decision (1 late)"
    );

    expect(line.closest("header")?.textContent).toContain(
        "haumea itself is healthy"
    );
    expect(line.closest("header")?.textContent).not.toContain("idle");
    expect(await screen.findByLabelText("2 need a decision")).toBeTruthy();
    // The tab of the browser names the page, with how many things wait.
    await waitFor(() => expect(document.title).toBe("(2) Policy · haumea"));

    expect(inboxSentence({ failed: 0, decisions: 0, late: 0 })).toBe(
        "Nothing needs you"
    );
    expect(shellStatus(healthyBoard(), 0, false, 0).text).toBe(
        "Healthy and idle"
    );
    expect(shellStatus(healthyBoard(), 0, false, 2).text).toBe(
        "haumea itself is healthy"
    );
});

it("shows what a person needs to judge an Approval, and what Approve and Deny do, before the press", async () => {
    const { list } = await show(night([approval("k-lang", "LANG")]));

    const block = within(
        within(list).getByRole("group", { name: "Approval for builds_env" })
    );

    expect(
        block.getByText("Answers one environment variable of the server.")
    ).toBeTruthy();
    expect(
        block.getByText(
            "It may change something: the tool does not say that it only reads."
        )
    ).toBeTruthy();
    expect(
        block.getByText("I need the locale to read the build log.")
    ).toBeTruthy();
    expect(block.getByText("Dana, who asked through ops")).toBeTruthy();
    expect(
        block
            .getByRole("link", { name: "tool permission 2" })
            .getAttribute("href")
    ).toBe("#policy/tools?rule=2");
    // The arguments in full, a long value collapsed.
    expect(block.getByText("LANG")).toBeTruthy();
    expect(
        block.getByRole("button", { name: "Show all 300 characters" })
    ).toBeTruthy();
    expect(
        block.getByText(
            "Approve runs this one call. It cannot be taken back. Deny: the call does not run. The agent is told and may propose something else or stop."
        )
    ).toBeTruthy();
    // Nobody is signed in: the record says so, and a name can be given.
    expect(
        block.getByText(
            /^Recorded as answered at the dashboard on this machine\./
        )
    ).toBeTruthy();
});

it("moves with j and k, approves with a, and denies with d after a reason that goes with the answer", async () => {
    const user = userEvent.setup();

    setClaimedName("Dana");

    const posts: string[] = [];

    const overview = night([
        approval("k-home", "HOME"),
        approval("k-lang", "LANG"),
    ]);

    stubApi(base(overview), {
        "/api/ask/approval?id=c1": () => Response.json({ done: true }),
    });

    const real = globalThis.fetch;

    // SAFETY: the stub of the API takes a path and the options of a request, as this page calls `fetch`.
    globalThis.fetch = ((path: string, init?: RequestInit) => {
        if (init?.method === "POST") posts.push(`${path} ${String(init.body)}`);

        return real(path, init);
    }) as typeof fetch;

    mount(<Overview route={routeOf("#overview")} />);

    const list = await screen.findByRole("list", {
        name: "Work that needs a decision",
    });

    const open = () =>
        entries(list).find((entry) => entry.hasAttribute("data-open"));

    // The first entry is open with its whole context; the others are two lines.
    expect(open()?.getAttribute("data-item")).toBe("k-home");
    expect(
        within(list).getAllByRole("button", { name: "Approve" })
    ).toHaveLength(1);

    await user.keyboard("j");
    await waitFor(() =>
        expect(open()?.getAttribute("data-item")).toBe("k-lang")
    );
    await waitFor(() => expect(document.activeElement).toBe(open()));
    await user.keyboard("k");
    await waitFor(() =>
        expect(open()?.getAttribute("data-item")).toBe("k-home")
    );

    await user.keyboard("a");
    await waitFor(() =>
        expect(posts).toEqual([
            '/api/ask/approval?id=c1 {"approvalId":"ap-k-home","verdict":"approve","name":"Dana"}',
        ])
    );

    await user.keyboard("j");
    await waitFor(() =>
        expect(open()?.getAttribute("data-item")).toBe("k-lang")
    );
    // A press counts only when the entry has drawn its answer and the list is still: wait for both.
    await waitFor(() => {
        expect(document.activeElement).toBe(open());
        expect(list.hasAttribute("data-settling")).toBe(false);
        expect(
            open()?.querySelector<HTMLButtonElement>('[data-action="deny"]')
                ?.disabled
        ).toBe(false);
    });
    await user.keyboard("d");

    const why = await screen.findByRole("textbox", {
        name: "Why you deny it. The agent reads this.",
    });

    await user.type(why, "LANG is fine, but not now{Enter}");
    await waitFor(() =>
        expect(posts[1]).toBe(
            '/api/ask/approval?id=c1 {"approvalId":"ap-k-lang","verdict":"deny","reason":"LANG is fine, but not now","name":"Dana"}'
        )
    );
});

it("lets an answered entry leave, moves the next one up, and counts down", async () => {
    let items = [approval("k-home", "HOME"), approval("k-lang", "LANG")];

    stubApi(base(night(items)), {
        "/api/overview": () => Response.json(night(items)),
    });

    mount(<Overview route={routeOf("#overview")} />);

    const list = await screen.findByRole("list", {
        name: "Work that needs a decision",
    });

    expect(visibleText()).toContain("2 things need you");

    // haumea took the answer: the next read has one entry less.
    items = [approval("k-lang", "LANG")];

    await waitFor(() => expect(visibleText()).toContain("1 thing needs you"), {
        timeout: 6000,
    });
    // The answered one folds away; the one that is left has the focus of the queue.
    await waitFor(() =>
        expect(
            entries(list)
                .filter((entry) => !entry.hasAttribute("data-leaving"))
                .map((entry) => [
                    entry.getAttribute("data-item"),
                    entry.hasAttribute("data-open"),
                ])
        ).toEqual([["k-lang", true]])
    );
    await waitFor(() => expect(entries(list)).toHaveLength(1), {
        timeout: 3000,
    });
});

it("builds the inbox of an older haumea from its decisions, with the Approval in place", () => {
    const older: OverviewAnswer = {
        ...healthyOverview(),
        decisions: [
            {
                row: row("k-7", "Read the build environment"),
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
    };

    expect(inboxOf(older).counts).toEqual({
        failed: 0,
        decisions: 1,
        late: 0,
        total: 1,
    });
    expect(inboxOf(older).items[0]).toMatchObject({
        id: "k-7",
        reason: { kind: "approval", actions: ["approve", "deny"] },
        need: { kind: "approval", approval: { id: "ap-1" } },
    });
});

const steps = (done: [boolean, boolean, boolean]): SetupStep[] => [
    {
        id: "model",
        done: done[0],
        title: "A model answers",
        said: done[0]
            ? "The models answer."
            : "The model endpoint did not answer.",
        command: "haumea doctor",
        place: ["settings", "models"],
        placeLabel: "Models and limits",
    },
    {
        id: "source",
        done: done[1],
        title: "A Source receives",
        said: "console is on, and no message has arrived yet. Send the first one in Ask.",
        command: "haumea source add <kind> <id>",
        place: ["ask"],
        placeLabel: "Send a request",
    },
    {
        id: "tools",
        done: done[2],
        title: "A tool may run",
        said: "No tool is connected.",
        command: "haumea policy tool <pattern> <tier>",
        place: ["policy", "tools"],
        placeLabel: "Tool permissions",
    },
];

it("leads a first setup with its three steps and their state, and steps aside when all three are done", async () => {
    stubApi(base({ ...healthyOverview(), setup: steps([true, false, false]) }));
    mount(<Overview route={routeOf("#overview")} />);

    const setup = within(
        await screen.findByRole("region", { name: "Set haumea up" })
    );

    expect(setup.getByText("1 of 3 done")).toBeTruthy();

    const all = setup.getAllByRole("listitem");

    expect(all.map((step) => step.hasAttribute("data-done"))).toEqual([
        true,
        false,
        false,
    ]);
    // The first step that is not done is the next one: it has the primary action and its command.
    expect(all[1]!.getAttribute("aria-current")).toBe("step");
    expect(
        within(all[1]!)
            .getByRole("link", { name: "Send a request" })
            .getAttribute("href")
    ).toBe("#ask");
    expect(
        within(all[1]!).getByText("haumea source add <kind> <id>")
    ).toBeTruthy();
    expect(
        within(all[2]!)
            .getByRole("link", { name: "Tool permissions" })
            .getAttribute("href")
    ).toBe("#policy/tools");
    // A step that is done offers nothing to do.
    expect(within(all[0]!).queryByRole("link")).toBeNull();

    cleanup();
    clearClients();
    stubApi(base({ ...healthyOverview(), setup: steps([true, true, true]) }));
    mount(<Overview route={routeOf("#overview")} />);
    await screen.findByRole("region", { name: "Needs your decision" });
    expect(screen.queryByRole("region", { name: "Set haumea up" })).toBeNull();
});
