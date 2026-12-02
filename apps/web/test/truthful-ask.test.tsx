// @vitest-environment jsdom
// Owns the checks that Ask tells the truth and says each thing one time: it reads the same health facts as the
// Overview (a model that is down, a judgement that failed), a message that could not be judged says so with
// "Judge again", a call stands under the message it followed, a result that is one call's answer shows one time,
// a question that was answered gives way, a link to a conversation haumea never had says so, and the prompt
// input picks a tool with its arguments from the schema.
import "./popup-environment";
import "./support/editor-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { type ChatMessage, type Conversation, type Health } from "@/lib/api";
import { type CallStep, type Capability, type Need } from "@/lib/api/answers";
import { type Judging } from "@/lib/api/inbox";
import { Ask } from "@/views/ask";
import { messageOf, typedArguments } from "@/views/ask/composer";
import {
    DEAD_MODEL,
    NOW,
    clearClients,
    healthyBoard,
    healthyOverview,
    mount,
    stubApi,
    visibleText,
    workingTicket,
} from "./support/dashboard";

afterEach(() => {
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
    sessionStorage.clear();
});

const TOOLS: Capability["tools"] = [
    {
        name: "builds_echo",
        description: "Answers the text it was given.",
        tier: "read",
        arguments: [{ name: "text", type: "string", required: true }],
    },
    {
        name: "builds_env",
        description: "Answers one environment variable of the server.",
        tier: "confirm",
        arguments: [{ name: "name", type: "string", required: true }],
    },
    {
        name: "builds_wait",
        description: "Waits some seconds.",
        tier: "auto",
        arguments: [{ name: "seconds", type: "number", required: true }],
    },
    {
        name: "builds_exit",
        description: "Ends the server.",
        tier: "deny",
        arguments: [],
    },
];

const RULES: Capability = {
    model: { name: "plugin:offline", rules: true },
    syntax: 'call <tool> {"argument": "value"}',
    examples: [],
    tools: TOOLS,
};

const REAL: Capability = {
    model: { name: "gpt-5", rules: false },
    examples: [],
    tools: TOOLS,
};

const person = (
    id: string,
    text: string,
    decision?: ChatMessage["decision"]
): ChatMessage => ({
    id,
    role: "person",
    at: NOW - 60_000,
    text,
    decision,
});

const said = (id: string, text: string, ticketId: string): ChatMessage => ({
    id,
    role: "haumea",
    at: NOW - 30_000,
    text,
    purpose: "result",
    ticketId,
});

const accepted = (ticketId: string) => ({
    kind: "accept",
    reason: "asked",
    ticketId,
});

interface World {
    capability?: Capability;
    conversation?: Conversation;
    steps?: Record<string, CallStep[]>;
    needs?: Need[];
    health?: Record<string, Health>;
    judging?: Judging;
}

/** A haumea that answers Ask's reads and the Overview's. `sent` holds what the page posted. */
const open = (world: World = {}) => {
    const sent: string[] = [];

    stubApi(
        {
            "/api/ask": { enabled: true, source: "console" },
            "/api/ask/conversations": [],
            "/api/tickets?state=open": [],
            "/api/overview": {
                ...healthyOverview(),
                health: world.health ?? healthyBoard(),
                judging: world.judging,
            },
        },
        {
            "/api/ask/capability": () =>
                Response.json(world.capability ?? RULES),
            "/api/needs": () => Response.json(world.needs ?? []),
            "/api/ask/steps?id=c1": () => Response.json(world.steps ?? {}),
            "/api/ask/conversation?id=c1": () =>
                Response.json(
                    world.conversation ?? {
                        id: "c1",
                        known: true,
                        messages: [],
                        tickets: [],
                        evaluating: false,
                    }
                ),
        }
    );

    const real = fetch;

    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
        if (init?.method === "POST") {
            sent.push(`${path} ${String(init.body)}`);

            return Promise.resolve(
                Response.json({ done: true, id: "console:new" })
            );
        }

        return real(path, init);
    });

    mount(<Ask id="c1" />);

    return sent;
};

const composer = () =>
    screen.getByRole<HTMLElement>("textbox", { name: "Message to haumea" });

const FAILING: Judging = {
    state: "failing",
    waiting: 1,
    failed: {
        at: NOW - 120_000,
        why: "The model endpoint http://127.0.0.1:1 did not answer. The message was not judged.",
        triggerId: "console:m1",
    },
    said: "The last message could not be judged, and none was judged since.",
};

it("never says that a model answers or that haumea works while the judging fails", async () => {
    open({
        capability: REAL,
        judging: FAILING,
        health: {
            ...healthyBoard(),
            "model: assessor": {
                state: "degraded",
                detail: DEAD_MODEL,
                since: NOW - 120_000,
            },
        },
        conversation: {
            id: "c1",
            known: true,
            messages: [
                person("console:m2", "please restart the payments build"),
            ],
            tickets: [],
            evaluating: true,
        },
    });

    // The header and the line of the message say that it is not judged, with why.
    expect(
        await screen.findByText("Not judged: the judging does not work")
    ).toBeTruthy();
    expect(
        await screen.findByText(
            /^haumea cannot judge this message now\. The last message could not be judged/
        )
    ).toBeTruthy();

    const text = visibleText();

    expect(text).not.toContain("haumea is working");
    expect(text).not.toContain("gpt-5 answers");
    // The line under the field says what happens to a message that is sent now.
    expect(text).toContain(
        "haumea cannot judge a new message now: The model endpoint http://127.0.0.1:1 did not answer. A message you send is stored and is not judged until you choose Judge again."
    );
    expect(composer().getAttribute("aria-placeholder")).toBe(
        "You can write. haumea stores the message"
    );
});

it("says that the model for the work is down, and since when, in place of naming it as the one that answers", async () => {
    open({
        capability: REAL,
        health: {
            ...healthyBoard(),
            "model: worker": {
                state: "degraded",
                detail: DEAD_MODEL,
                since: NOW - 5 * 60_000,
            },
        },
    });

    expect(
        await screen.findByText(
            /The model that does the work does not answer since 5 min ago\. A message you send is stored and judged; its work starts when the model answers\./
        )
    ).toBeTruthy();
    expect(visibleText()).not.toContain("gpt-5 answers");
});

it("says that a message could not be judged, why, and offers Judge again for that message", async () => {
    const sent = open({
        conversation: {
            id: "c1",
            known: true,
            messages: [
                person("console:m1", "please restart the payments build", {
                    kind: "unavailable",
                    reason: "The model endpoint did not answer.",
                    said: "The model endpoint did not answer.",
                }),
            ],
            tickets: [],
            evaluating: false,
        },
    });

    const user = userEvent.setup();
    const alert = within(await screen.findByRole("alert"));

    expect(alert.getByText("haumea could not judge this message")).toBeTruthy();
    expect(alert.getByText("The model endpoint did not answer.")).toBeTruthy();

    await user.click(alert.getByRole("button", { name: "Judge again" }));
    await waitFor(() =>
        expect(sent).toEqual(["/api/trigger/reevaluate?id=console%3Am1 {}"])
    );
});

const step = (
    id: string,
    tool: string,
    state: CallStep["state"],
    output: string,
    messageId: string
): CallStep => ({ id, tool, input: "{}", output, state, messageId });

it("puts each call under the message it followed, and says a result that is one call's answer one time", async () => {
    open({
        conversation: {
            id: "c1",
            known: true,
            messages: [
                person("console:m1", "call builds_fail {}", accepted("k-1")),
                said(
                    "r1",
                    "builds_fail did not run, or it failed: no such job",
                    "k-1"
                ),
                person(
                    "console:m2",
                    'call builds_echo {"text":"after"}',
                    accepted("k-1")
                ),
                said(
                    "r2",
                    'builds_echo answered [1]:\nafter a failure\n\n**Evidence**\n\n[1] `builds_echo {"text":"after"}`: `after a failure`',
                    "k-1"
                ),
            ],
            tickets: [
                {
                    ...workingTicket(),
                    id: "k-1",
                    open: false,
                    waiting: { on: "none", action: "ended completed" },
                },
            ],
            evaluating: false,
        },
        steps: {
            "k-1": [
                step(
                    "c1",
                    "builds_fail",
                    "failed",
                    "no such job",
                    "console:m1"
                ),
                step(
                    "c2",
                    "builds_echo",
                    "done",
                    "after a failure",
                    "console:m2"
                ),
            ],
        },
    });

    const log = await screen.findByRole("log", { name: "Messages" });

    const lists = await within(log).findAllByRole("list", {
        name: "Tool calls",
    });

    // Two messages, each with its own call under it: the later call is not listed under the earlier message.
    expect(lists).toHaveLength(2);
    expect(lists[0]!.textContent).toContain("builds_fail");
    expect(lists[0]!.textContent).not.toContain("builds_echo");
    expect(lists[1]!.textContent).toContain("builds_echo");

    // The answer of builds_echo is on the page one time; the sentence, the evidence and the row do not repeat it.
    expect(visibleText().match(/after a failure/g)).toHaveLength(1);
    expect(log.querySelectorAll("[data-slot=sole-answer]")).toHaveLength(1);
    expect(within(log).queryByText("Evidence")).toBeNull();
    // The failure is said by its call's row; the agent's line about it is one quiet sentence.
    expect(visibleText().match(/no such job/g)).toHaveLength(1);
    expect(
        within(log).getByText("The agent reported this and stopped.")
    ).toBeTruthy();
});

it("lets a question give way the moment a person writes again on that work", async () => {
    const need: Need = {
        kind: "question",
        key: "k-1:q",
        ticketId: "k-1",
        title: "Deploy payments",
        conversation: "c1",
        elsewhere: [],
        text: "Which monitor do you mean?",
        failed: false,
        at: new Date(NOW).toISOString(),
    };

    const asking: Conversation = {
        id: "c1",
        known: true,
        messages: [
            person("console:m1", "deploy payments", accepted("k-1")),
            said("q1", "Which monitor do you mean?", "k-1"),
        ],
        tickets: [
            {
                ...workingTicket(),
                id: "k-1",
                waiting: { on: "person", action: "answer: Which monitor" },
            },
        ],
        evaluating: false,
    };

    open({ conversation: asking, needs: [need] });

    expect(
        await screen.findByRole("group", {
            name: "Question of Deploy payments",
        })
    ).toBeTruthy();

    cleanup();
    clearClients();
    vi.unstubAllGlobals();

    // The person answered: their message stands after the question, and haumea reads it.
    open({
        conversation: {
            ...asking,
            messages: [
                ...asking.messages,
                person("console:m2", "the checkout one"),
            ],
            evaluating: true,
        },
        needs: [need],
    });

    await within(await screen.findByRole("log")).findByText("the checkout one");
    expect(
        screen.queryByRole("group", { name: "Question of Deploy payments" })
    ).toBeNull();
    expect(screen.queryByText("Waits for your answer, below")).toBeNull();
});

it("says that haumea has no such conversation, and starts no new one in silence", async () => {
    open({
        conversation: {
            id: "c1",
            known: false,
            messages: [],
            tickets: [],
            evaluating: false,
        },
    });

    expect(
        await screen.findByRole("heading", { name: "No such conversation" })
    ).toBeTruthy();
    expect(
        within(screen.getByRole("log", { name: "Messages" }))
            .getByRole("link", { name: "New conversation" })
            .getAttribute("href")
    ).toBe("#ask");
    // No field: a message typed here would start a conversation under a made-up id.
    expect(
        screen.queryByRole("textbox", { name: "Message to haumea" })
    ).toBeNull();
});

it("picks a tool with a slash, asks for its arguments from the schema, and sends the call the model reads", async () => {
    const user = userEvent.setup();
    const sent = open();

    await screen.findByRole("heading", { name: "Ask haumea" });
    await user.click(composer());
    await user.keyboard("/builds_e");

    // The tools stand under what the Policy does with each; one without a permission cannot be chosen.
    // jsdom lays nothing out, so the list of the menu is read from the page itself.
    await waitFor(() =>
        expect(document.querySelectorAll("[role=option]").length).toBe(3)
    );

    const options = Array.from(
        document.querySelectorAll<HTMLElement>("[role=option]")
    );

    expect(options.map((option) => option.textContent)).toEqual([
        expect.stringContaining("builds_echo <text>"),
        expect.stringContaining("builds_env <name>"),
        expect.stringContaining("builds_exit"),
    ]);
    expect(options[2]!.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Asks you first")).toBeTruthy();

    await user.keyboard("nv{Enter}");
    await user.keyboard("LANG{Enter}");

    // The call is one token in the line, and the line under the field says what the Policy does with it.
    const token = composer().querySelector("[data-token-type=tool]");

    expect(token?.textContent).toContain("builds_env name=LANG");
    expect(
        await screen.findByText(/a person approves each call\./)
    ).toBeTruthy();

    await user.keyboard("{Enter}");
    await waitFor(() =>
        expect(sent).toEqual([
            '/api/ask/send?id=c1 {"text":"call builds_env {\\"name\\":\\"LANG\\"}"}',
        ])
    );
});

it("types the arguments of a call by the tool's schema, and says which one does not fit before it sends", () => {
    const wait = TOOLS[2];

    expect(typedArguments(wait, { seconds: "3" })).toEqual({
        args: { seconds: 3 },
    });
    expect(typedArguments(wait, { seconds: "soon" })).toEqual({
        problem: 'seconds of builds_wait must be a number, and "soon" is none.',
    });
    expect(typedArguments(wait, {})).toEqual({
        problem: "builds_wait needs seconds.",
    });

    const call = {
        type: "tool",
        value: JSON.stringify({ tool: "builds_wait", args: { seconds: "3" } }),
        label: "builds_wait seconds=3",
    };

    // The offline rule model reads its one syntax; a real model reads a sentence.
    expect(messageOf([call], RULES)).toEqual({
        text: 'call builds_wait {"seconds":3}',
    });
    expect(messageOf([call, " then tell me"], REAL)).toEqual({
        text: 'Call the tool builds_wait with {"seconds":3}. then tell me',
    });
    // A message about a piece of work goes to the conversation of that work.
    expect(
        messageOf(
            [
                {
                    type: "work",
                    value: JSON.stringify({
                        id: "k-9",
                        title: "Deploy",
                        conversation: "c9",
                    }),
                    label: "@Deploy",
                },
                " is it done?",
            ],
            REAL
        )
    ).toEqual({
        text: "is it done?",
        about: { id: "k-9", title: "Deploy", conversation: "c9" },
    });
});
