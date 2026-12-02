// @vitest-environment jsdom
// Owns checks of the story of one piece of work: a title a person reads, the outcome first with its evidence
// linked to the trace, what is needed now with its action, only the actions that apply, the trace with each
// call's state, time, input beside output, rule and Approval, why the work was allowed, and the record one line
// below. The list of Work has its own file (`work-list.test.tsx`).
import "./popup-environment";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { stepsOf } from "@/components/trace/steps";
import { toast } from "@/components/ui/toast";
import { WorkDetail } from "@/components/work/detail";
import { WorkTitle } from "@/components/work-row";
import type { TicketDetail, TicketRow } from "@/lib/api";
import { codeNames, linePieces, namesIn, oneLine } from "@/lib/format";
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

afterEach(() => {
    act(() => toast.dismiss());
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
    location.hash = "";
});

const at = (agoMs: number) => new Date(NOW - agoMs).toISOString();

const COMMAND = 'call builds_echo {"text":"hi"}';

/** A piece of work a person asked for with a typed command, that ran one tool and ended. */
const done: TicketRow = {
    ...workingTicket(),
    id: "k-2",
    title: COMMAND,
    request: COMMAND,
    actor: "Operator",
    source: "console",
    open: false,
    waiting: { on: "none", action: "" },
    ended: { by: "executor", outcome: "completed", at: at(60_000) },
    latest: {
        state: "ready",
        at: at(61_000),
        text: "builds_echo answered [1]: hi",
    },
    can: { retry: false, status: false },
};

const story: TicketDetail = {
    ...bareTicket(done),
    conversation: "c1",
    ticket: {
        ...bareTicket(done).ticket,
        mandate: {
            scope: "Echo the text hi.",
            strength: "explicit",
            policyVersion: "p-1a2b3c",
            rules: [],
        },
        threads: ["console:c1"],
        ended: done.ended,
        reports: [
            { state: "progress", text: "I call the tool.", at: at(70_000) },
            {
                state: "ready",
                text: "builds_echo answered [1]: hi",
                at: at(61_000),
                evidence: [
                    {
                        callId: "call-1",
                        claim: "The answer of builds_echo.",
                        quote: "hi",
                    },
                ],
            },
        ],
        assignments: [{ id: "k-2:a0", state: "ended", createdAt: at(80_000) }],
    },
    triggers: [
        {
            id: "console:m1",
            source: "console",
            actor: { id: "operator", name: "Operator" },
            text: COMMAND,
            at: at(80_000),
        },
    ],
    decisions: [
        {
            id: "d-1",
            triggerId: "console:m1",
            kind: "accept",
            reason: "A person asked.",
            at: at(80_000),
        },
    ],
    history: [
        {
            role: "user",
            parts: [
                {
                    type: "text",
                    text: COMMAND,
                    from: { kind: "person", name: "Operator", context: false },
                },
            ],
        },
        {
            role: "assistant",
            parts: [
                {
                    type: "call",
                    id: "call-1",
                    name: "builds_echo",
                    text: '{"text":"hi"}',
                },
            ],
        },
        {
            role: "tool",
            parts: [
                {
                    type: "result",
                    id: "call-1",
                    name: "builds_echo",
                    text: "hi",
                },
            ],
        },
        {
            role: "assistant",
            parts: [
                { type: "call", id: "call-2", name: "builds_fail", text: "{}" },
            ],
        },
        {
            role: "tool",
            parts: [
                {
                    type: "result",
                    id: "call-2",
                    name: "builds_fail",
                    text: "no such job",
                    failed: true,
                },
            ],
        },
    ],
    sources: {
        "call-1": {
            tool: "builds_echo",
            args: '{"text":"hi"}',
            text: "hi",
            failed: false,
        },
    },
};

const DECISION = story.decisions[0]!;

/** The same work as a haumea of today answers it: each call with its record, and why the work was allowed. */
const recorded: TicketDetail = {
    ...story,
    calls: [
        {
            id: "call-1",
            tool: "builds_echo",
            input: '{"text":"hi"}',
            output: "hi",
            state: "done",
            startedAt: NOW - 70_000,
            endedAt: NOW - 69_760,
            rule: { number: 1, pattern: "builds_*", tier: "confirm" },
            approval: {
                id: "k-2:call-1",
                state: "approve",
                askedAt: NOW - 75_000,
                settledAt: NOW - 70_001,
                by: "Ada",
            },
        },
        {
            id: "call-2",
            tool: "builds_fail",
            input: "{}",
            output: "no such job",
            state: "failed",
            startedAt: NOW - 69_000,
            endedAt: NOW - 68_000,
            rule: { number: 1, pattern: "builds_*", tier: "confirm" },
        },
    ],
    authorization: {
        said: "Operator asked for this work: Operator addressed haumea on console, and the Policy lets them ask.",
        policyVersion: "p-1a2b3c",
        current: false,
        rules: [],
        assessment: "A person asked.",
        own: [{ ...DECISION, ticketId: "k-2" }],
        related: [
            {
                id: "d-2",
                triggerId: "console:m0",
                kind: "ignore",
                reason: "not_addressed",
                said: "The message was not addressed to haumea.",
                at: at(900_000),
            },
        ],
    },
};

it("tells one story: a title a person reads, the outcome with its evidence, the trace, why it was allowed, and the record one line below", async () => {
    stubApi({ "/api/ticket?id=k-2": recorded });

    const user = userEvent.setup();

    mountAt("#work/k-2", () => <WorkDetail id="k-2" />);

    // A title that is still the person's raw command is not the heading: the heading says what ran, in words.
    const title = await screen.findByRole("heading", { level: 1 });

    expect(title.textContent).toBe("Run builds_echo and 1 more tool");
    expect(title.querySelector("code")?.textContent).toBe("builds_echo");
    expect(screen.getByText(/^by the agent, /)).toBeTruthy();

    // The request stands one time on the page, as code under the heading: the trace names it and does not
    // repeat it, and the other places are one level below.
    expect(visibleText().split(COMMAND).length - 1).toBe(1);
    expect(screen.getByText(COMMAND).className).toContain("font-mono");
    expect(screen.getByText("Operator asked for this work")).toBeTruthy();

    // Ended work needs nothing now: that section is not there.
    expect(
        screen
            .getAllByRole("region")
            .map((region) => region.getAttribute("aria-label"))
    ).toEqual(["Outcome", "What happened", "Why this was allowed"]);

    const outcome = screen.getByRole("region", { name: "Outcome" });

    // The latest Report is the outcome. It is the answer of one call and says nothing more: the page shows
    // the call and its answer one time, and not the sentence, the claim, the quote and the whole result again.
    expect(within(outcome).getByText("result")).toBeTruthy();
    expect(outcome.querySelectorAll("[data-slot=sole-answer]")).toHaveLength(1);
    expect(
        outcome.querySelector("[data-slot=sole-answer] pre")?.textContent
    ).toBe("hi");
    expect(
        within(outcome).queryByText("The answer of builds_echo.")
    ).toBeNull();
    expect(within(outcome).queryByText("Evidence")).toBeNull();
    expect(within(outcome).queryByText("I call the tool.")).toBeNull();
    expect(
        within(outcome).getByRole("button", { name: "1 earlier report" })
    ).toBeTruthy();
    // In a Report, a tool's name is code: Markdown must not read its underscore.
    expect(within(outcome).getAllByText("builds_echo")[0]!.tagName).toBe(
        "CODE"
    );
    // No raw id is on the page.
    expect(visibleText()).not.toMatch(/console:m1|k-2:a0|console:c1/);

    const why = screen.getByRole("region", { name: "Why this was allowed" });

    // The Decision in words, the Policy of that moment, and the model's words labeled as the model's.
    expect(
        within(why).getByText(
            /^Operator asked for this work: Operator addressed/
        )
    ).toBeTruthy();
    expect(within(why).getByText("p-1a2b3c").tagName).toBe("CODE");
    expect(within(why).getByText(/The Policy changed since/)).toBeTruthy();
    expect(
        within(why).getByText(
            "What the model said about the request. It explains; the Policy decided."
        )
    ).toBeTruthy();
    expect(within(why).getByText("A person asked.")).toBeTruthy();
    // The Decision that opened the work is this work's own; one about another message is related, and closed.
    expect(within(why).getByText("accepted")).toBeTruthy();
    expect(within(why).getByText("This opened the work.")).toBeTruthy();
    expect(within(why).queryByText("ignored")).toBeNull();

    await user.click(
        within(why).getByRole("button", {
            name: "Related: 1 other decision in the same conversation, not about this work",
        })
    );
    expect(
        await within(why).findByText("The message was not addressed to haumea.")
    ).toBeTruthy();

    await user.click(
        screen.getByRole("button", {
            name: "Record: messages, attempts and ids",
        })
    );
    expect(await screen.findAllByText("Attempt 1")).toHaveLength(2);
    // The raw ids are in the record, each with a button that copies it.
    expect(screen.getByText("console:m1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy Ticket" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy Call 1" })).toBeTruthy();
    expect(
        screen
            .getByRole("link", { name: "Open the conversation" })
            .getAttribute("href")
    ).toBe("#ask/c1");
});

it("lays calls that have a start and an end out on one time axis, each row with its state and how long it took", async () => {
    stubApi({ "/api/ticket?id=k-2": recorded });

    const user = userEvent.setup();

    mountAt("#work/k-2", () => <WorkDetail id="k-2" />);

    const trace = await screen.findByRole("treegrid", {
        name: "What happened",
    });

    const rows = () =>
        within(trace)
            .getAllByRole("row")
            .filter((row) => row.hasAttribute("data-step"));

    // The message, and two calls with their results.
    expect(rows()).toHaveLength(3);

    const [, call, failedCall] = rows();

    expect(within(call!).getByText("builds_echo").tagName).toBe("CODE");
    expect(within(call!).getByText("ran")).toBeTruthy();
    // The time the tool ran; the wait for the person before it is drawn apart on the bar.
    expect(within(call!).getByText("240 ms")).toBeTruthy();
    expect(
        within(call!)
            .getByRole("gridcell", { name: /^Starts .* takes/ })
            .querySelector<HTMLElement>("[data-slot=trace-wait]")?.style.width
    ).toMatch(/^9\d/);
    expect(within(failedCall!).getByText("failed").className).toContain(
        "text-fault"
    );
    expect(within(failedCall!).getByText("no such job")).toBeTruthy();
    expect(within(failedCall!).getByText("1.0 s")).toBeTruthy();

    // The trace says in a few words what it holds: its steps, its calls, and the calls that ended otherwise.
    expect(
        within(screen.getByRole("region", { name: "What happened" })).getByText(
            "3 steps · 2 tool calls · 1 did not complete"
        )
    ).toBeTruthy();

    // Closed, a row is one line; open, it has the input beside the output, the rule and the Approval.
    expect(within(trace).queryByText("Input")).toBeNull();

    await user.click(call!);

    await waitFor(() => expect(location.hash).toBe("#work/k-2?step=call-1"));
    expect(within(trace).getByText("Input")).toBeTruthy();
    expect(within(trace).getByText('{"text":"hi"}').tagName).toBe("PRE");
    expect(within(trace).getByText("Output")).toBeTruthy();
    expect(
        within(trace)
            .getByRole("link", { name: "Tool permission 1" })
            .getAttribute("href")
    ).toBe("#policy/tools?rule=1");
    expect(
        within(trace).getByText(
            /^Approved by Ada, .* \(asked 5\.0 s before\)\.$/
        )
    ).toBeTruthy();

    // A second press closes the row. A failed call, opened, shows the tool's error one time.
    await user.click(rows()[1]!);
    await waitFor(() => expect(location.hash).toBe("#work/k-2"));

    await user.click(rows()[2]!);
    expect(
        await within(trace).findByText("Output: the tool's error")
    ).toBeTruthy();
    expect(
        within(trace)
            .getAllByText("no such job")
            .filter((element) => element.tagName === "PRE")
    ).toHaveLength(1);
});

it("leads from a piece of evidence to the call it cites, and opens that call", async () => {
    stubApi({ "/api/ticket?id=k-2": recorded });

    const user = userEvent.setup();

    mountAt("#work/k-2", () => <WorkDetail id="k-2" />);

    const evidence = await screen.findByRole("link", {
        name: "Evidence 1: show the call in the trace",
    });

    expect(evidence.getAttribute("href")).toBe("#work/k-2?step=call-1");

    await user.click(evidence);

    const trace = screen.getByRole("treegrid", { name: "What happened" });

    await waitFor(() =>
        expect(
            within(trace)
                .getAllByRole("row")
                .find((row) => row.getAttribute("data-step") === "call-1")
                ?.hasAttribute("data-open")
        ).toBe(true)
    );
    expect(within(trace).getByText("Input")).toBeTruthy();
});

it("falls back to rows on a line when the calls have no times, with each call's input beside its output", async () => {
    // An answer of an older haumea: the history alone, no record of the calls.
    stubApi({ "/api/ticket?id=k-2": story });

    const user = userEvent.setup();

    mountAt("#work/k-2", () => <WorkDetail id="k-2" />);

    const trace = await screen.findByRole("list", { name: "What happened" });
    const steps = within(trace).getAllByRole("listitem");

    // Five parts of the history are three steps: the message, and two calls with their results.
    expect(steps).toHaveLength(3);
    expect(steps[0]!.textContent).toContain("Operator asked for this work");

    const call = steps[1]!;

    expect(within(call).getByText("builds_echo").tagName).toBe("CODE");
    expect(within(call).getByText("ran")).toBeTruthy();
    expect(within(call).queryByText("Input")).toBeNull();

    await user.click(
        within(call).getByRole("button", { name: "Open builds_echo" })
    );

    expect(await within(call).findByText("Input")).toBeTruthy();
    expect(within(call).getByText('{"text":"hi"}').tagName).toBe("PRE");
    expect(within(call).getByText("Output")).toBeTruthy();
    expect(within(steps[2]!).getByText("failed").className).toContain(
        "text-fault"
    );

    // Without the authorization of today's answer, the page says what the Mandate holds and lists the Decisions.
    const why = screen.getByRole("region", { name: "Why this was allowed" });

    expect(within(why).getByText("Operator asked for it.")).toBeTruthy();
    expect(within(why).getByText("A person asked.")).toBeTruthy();
});

it("says plainly that nobody knows what a cut call did, and what a person can do about it", async () => {
    const asked = stubApi({
        "/api/ticket?id=k-2": {
            ...recorded,
            row: {
                ...recorded.row,
                open: true,
                can: { retry: true, status: false },
                waiting: { on: "person", action: "check" },
            },
            calls: [
                {
                    ...recorded.calls![1]!,
                    state: "unknown",
                    checked: false,
                    endedAt: undefined,
                },
            ],
        },
    });

    const user = userEvent.setup();

    mountAt("#work/k-2?step=call-2", () => <WorkDetail id="k-2" />);

    const trace = await screen.findByRole("list", { name: "What happened" });

    expect(within(trace).getByText("unknown outcome")).toBeTruthy();
    expect(
        within(trace).getByText(
            /^Nobody knows whether this call had its effect: it was cut while it ran/
        )
    ).toBeTruthy();
    // Retry is there because haumea says it would take it.
    expect(within(trace).getByRole("button", { name: "Retry" })).toBeTruthy();

    await user.click(
        within(trace).getByRole("button", { name: "I checked it" })
    );
    await waitFor(() =>
        expect(
            asked.some(
                (entry) =>
                    entry.path ===
                    "/api/ticket/uncertain/checked?id=k-2&call=call-2"
            )
        ).toBe(true)
    );
});

it("folds a call of haumea_report into the Report it made", () => {
    const steps = stepsOf(
        [
            {
                role: "assistant",
                parts: [
                    {
                        type: "call",
                        id: "r1",
                        name: "haumea_report",
                        text: '{"state":"ready","text":"builds_echo answered [1]: hi"}',
                    },
                ],
            },
            {
                role: "tool",
                parts: [
                    {
                        type: "result",
                        id: "r1",
                        name: "haumea_report",
                        text: "Recorded.",
                    },
                ],
            },
        ],
        [],
        story.ticket.reports
    );

    expect(steps).toEqual([
        {
            kind: "report",
            key: "r1",
            state: "ready",
            text: "builds_echo answered [1]: hi",
            report: story.ticket.reports[1],
            refused: undefined,
        },
    ]);
});

it("pairs a call with its result wherever it stands, and keeps a call that has no result yet", () => {
    const steps = stepsOf([
        {
            role: "system",
            parts: [{ type: "text", text: "You are an agent." }],
        },
        {
            role: "assistant",
            parts: [
                { type: "text", text: "I look." },
                { type: "call", id: "a", name: "builds_list", text: "{}" },
                { type: "call", id: "b", name: "builds_log", text: '{"id":1}' },
            ],
        },
        {
            role: "tool",
            parts: [
                { type: "result", id: "b", name: "builds_log", text: "log" },
                { type: "result", id: "z", name: "orphan_tool", text: "late" },
            ],
        },
    ]);

    expect(
        steps.map((step) =>
            step.kind === "call"
                ? [step.name, step.input, step.output]
                : [step.kind, step.text]
        )
    ).toEqual([
        ["brief", "You are an agent."],
        ["said", "I look."],
        ["builds_list", "{}", undefined],
        ["builds_log", '{"id":1}', "log"],
        ["orphan_tool", "", "late"],
    ]);
});

it("keeps the underscores of a tool's name: a name is code in a line and in Markdown, and never loses a letter", () => {
    // One line is shown as written: a code span is code, and no other character is taken out.
    expect(linePieces("**builds_echo** answered `[1]`")).toEqual([
        { code: false, text: "**" },
        { code: true, text: "builds_echo" },
        { code: false, text: "** answered " },
        { code: true, text: "[1]" },
    ]);
    expect(oneLine("build #412 failed:\n  a > b, <id> and 2 * 3")).toBe(
        "build #412 failed: a > b, <id> and 2 * 3"
    );
    expect(
        linePieces("haumea policy rule test <source> '<event json>' #2")
            .map((piece) => piece.text)
            .join("")
    ).toBe("haumea policy rule test <source> '<event json>' #2");
    expect(namesIn("on_call_lookup answered: Alice")).toEqual([
        { code: true, text: "on_call_lookup" },
        { code: false, text: " answered: Alice" },
    ]);
    expect(
        codeNames("Tools: builds_echo, `builds_env` and on_call_lookup.")
    ).toBe("Tools: `builds_echo`, `builds_env` and `on_call_lookup`.");
    expect(codeNames("```\nbuilds_echo\n```")).toBe("```\nbuilds_echo\n```");

    mount(
        <WorkTitle title="Find the on_call_lookup owner" request={COMMAND} />
    );

    // A title that haumea wrote is a sentence, with the name in it as code.
    expect(screen.getByText("on_call_lookup").tagName).toBe("CODE");
});

const waiting: TicketRow = {
    ...workingTicket(),
    id: "k-7",
    title: "Read the build environment",
    waiting: { on: "person", action: "approve builds_env (name=HOME)" },
    can: { retry: false, status: false },
};

const asks: TicketDetail = {
    ...bareTicket(waiting),
    conversation: "c1",
    approval: {
        id: "ap-1",
        ticketId: "k-7",
        tool: "builds_env",
        summary: "name=HOME",
        conversation: "c1",
        elsewhere: [],
    },
};

it("offers Approve and Deny on work that waits for an Approval, and no action that haumea would refuse", async () => {
    const asked = stubApi(
        { "/api/ticket?id=k-7": asks },
        // The answer is on its way for as long as the test looks.
        {
            "/api/ask/approval?id=c1": () =>
                new Promise<Response>(() => undefined),
        }
    );

    const user = userEvent.setup();

    mount(<WorkDetail id="k-7" />);

    const needed = await screen.findByRole("region", { name: "Needed now" });

    expect(within(needed).getByText("builds_env").tagName).toBe("CODE");
    // Retry and Ask for status would be refused for this work: they are not offered, and the page says when
    // they are.
    expect(within(needed).queryByRole("button", { name: "Retry" })).toBeNull();
    expect(
        within(needed).queryByRole("button", { name: "Ask for status" })
    ).toBeNull();
    expect(
        within(needed).getByText(
            "Retry shows when the work is blocked or failed; Ask for status when the agent waits."
        )
    ).toBeTruthy();
    expect(
        within(needed).getByRole("button", { name: "Stop work" })
    ).toBeTruthy();

    // What Deny does is said before the press, and the denial is one deliberate press after it.
    expect(
        within(needed).getByText(
            /Deny: the call does not run\. The agent is told and may propose something else or stop\./
        )
    ).toBeTruthy();
    await user.click(within(needed).getByRole("button", { name: "Deny" }));
    await user.dblClick(
        await screen.findByRole("button", { name: "Deny the call" })
    );

    await waitFor(() =>
        expect(asked.filter((entry) => entry.method === "POST")).toEqual([
            { path: "/api/ask/approval?id=c1", method: "POST" },
        ])
    );
});

it("offers Retry on blocked work and Ask for status on work whose agent waits, as haumea says", async () => {
    const blocked: TicketRow = {
        ...waiting,
        waiting: { on: "person", action: "answer: Which environment?" },
        can: { retry: true, status: false },
    };

    const asked = stubApi({
        "/api/ticket?id=k-7": {
            ...bareTicket(blocked),
            conversation: "c1",
            ticket: {
                ...bareTicket(blocked).ticket,
                reports: [
                    {
                        state: "blocked",
                        text: "Which environment?",
                        at: at(5000),
                    },
                ],
            },
        },
        "/api/ticket?id=k-8": bareTicket({
            ...workingTicket(),
            id: "k-8",
            can: { retry: false, status: true },
        }),
    });

    const user = userEvent.setup();

    mount(<WorkDetail id="k-7" />);

    const needed = await screen.findByRole("region", { name: "Needed now" });

    // The question is the Report above: it is not written out a second time.
    expect(
        within(needed).getByText(
            "The agent waits for a person's answer to its report."
        )
    ).toBeTruthy();
    expect(
        within(needed)
            .getByRole("link", { name: "Answer in the conversation" })
            .getAttribute("href")
    ).toBe("#ask/c1");
    expect(
        within(needed).queryByRole("button", { name: "Ask for status" })
    ).toBeNull();

    await user.click(within(needed).getByRole("button", { name: "Retry" }));
    await waitFor(() =>
        expect(
            asked.some((entry) => entry.path === "/api/ticket/retry?id=k-7")
        ).toBe(true)
    );

    cleanup();
    mount(<WorkDetail id="k-8" />);

    const other = await screen.findByRole("region", { name: "Needed now" });

    expect(
        within(other).getByRole("button", { name: "Ask for status" })
    ).toBeTruthy();
    expect(within(other).queryByRole("button", { name: "Retry" })).toBeNull();
});

it("adds a note, and stops work only after a person confirms", async () => {
    const asked = stubApi({ "/api/ticket?id=k-7": asks });
    const user = userEvent.setup();

    mount(<WorkDetail id="k-7" />);

    const note = await screen.findByRole("textbox", {
        name: "A note for the agent",
    });

    const add = screen.getByRole("button", { name: "Send note" });

    expect(add.hasAttribute("disabled")).toBe(true);

    await user.type(note, "The build runs on staging.");
    await user.click(add);
    await waitFor(() =>
        expect(
            asked.some((entry) => entry.path === "/api/ticket/note?id=k-7")
        ).toBe(true)
    );

    await user.click(screen.getByRole("button", { name: "Stop work" }));

    // The question names the work it ends.
    const question = await screen.findByRole("alertdialog", {
        name: /^Stop ".+"\?$/,
    });

    expect(
        asked.some((entry) => entry.path.startsWith("/api/ticket/stop"))
    ).toBe(false);

    await user.click(
        within(question).getByRole("button", { name: "Stop the work" })
    );
    await waitFor(() =>
        expect(
            asked.some((entry) => entry.path === "/api/ticket/stop?id=k-7")
        ).toBe(true)
    );
});

it("keeps a call with an unknown outcome in sight after the work ended, until a person checked it", async () => {
    const cut: TicketRow = { ...done, id: "k-3", uncertain: 1 };

    const asked = stubApi({
        "/api/ticket?id=k-3": {
            ...bareTicket(cut),
            ticket: {
                ...bareTicket(cut).ticket,
                ended: cut.ended,
                uncertain: [
                    { callId: "c-9", tool: "deploy_service", at: at(90_000) },
                ],
            },
        },
    });

    const user = userEvent.setup();

    mount(<WorkDetail id="k-3" />);

    const check = await screen.findByRole("region", { name: "Still to check" });

    expect(
        within(check).getByText("Tool calls with an unknown outcome")
    ).toBeTruthy();
    expect(within(check).getByText("deploy_service").tagName).toBe("CODE");
    // The work ended: nothing else can be done to it.
    expect(
        within(check).queryByRole("button", { name: "Stop work" })
    ).toBeNull();

    await user.click(
        within(check).getByRole("button", { name: "I checked it" })
    );
    await waitFor(() =>
        expect(
            asked.some(
                (entry) =>
                    entry.path ===
                    "/api/ticket/uncertain/checked?id=k-3&call=c-9"
            )
        ).toBe(true)
    );
});

it("says that a piece of work is not there, with the way back to the list", async () => {
    stubApi(
        {},
        {
            "/api/ticket?id=gone": () =>
                Response.json({ error: "No Ticket gone." }, { status: 404 }),
        }
    );
    mount(<WorkDetail id="gone" />);

    expect(
        await screen.findByText(/^haumea has no work with this id\./)
    ).toBeTruthy();
    expect(
        screen.getByRole("link", { name: "All work" }).getAttribute("href")
    ).toBe("#work");
    // A work that is not there is no failure to try again.
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});
