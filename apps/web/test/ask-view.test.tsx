// @vitest-environment jsdom
// Owns checks of what a person relies on in Ask: the page says honestly who answers and offers messages that
// work, a tool call is a step that says why it did not answer, the header says whose turn it is, the keys of the
// composer work and are listed, a draft survives a reload, and a person who reads older messages is not moved.
import "./popup-environment";
import "./support/editor-environment";
import {
    act,
    cleanup,
    fireEvent,
    screen,
    waitFor,
    within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { registered } from "@/components/shortcuts";
import type { ChatMessage, Conversation, TicketRow } from "@/lib/api";
import type { CallStep, Capability, Need } from "@/lib/api/answers";
import { Ask } from "@/views/ask";
import { found } from "@/views/ask/conversations";
import { Steps } from "@/views/ask/steps";
import {
    clearClients,
    mount,
    mountAt,
    stubApi,
    workingTicket,
} from "./support/dashboard";

afterEach(() => {
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
    sessionStorage.clear();
    location.hash = "";
});

/** What stands in the message field: the field is an editor of ui-sdk, which holds its words as text. */
const typed = (field: Element): string =>
    (field.textContent ?? "").replace(/\u200b/g, "");

const RULES: Capability = {
    model: { name: "plugin:offline", rules: true },
    syntax: 'call <tool> {"argument": "value"}',
    examples: [
        {
            text: 'call builds_echo {"text":"hello"}',
            tool: "builds_echo",
            tier: "read",
        },
        {
            text: 'call builds_env {"name":"hello"}',
            tool: "builds_env",
            tier: "confirm",
        },
    ],
    tools: [
        {
            name: "builds_echo",
            description: "Answers the text.",
            tier: "read",
            arguments: [],
        },
        {
            name: "builds_env",
            description: "Reads a variable.",
            tier: "confirm",
            arguments: [],
        },
        {
            name: "builds_exit",
            description: "Ends the server.",
            tier: "deny",
            arguments: [],
        },
    ],
};

const MODEL: Capability = {
    model: { name: "gpt-5", rules: false },
    examples: [],
    tools: RULES.tools,
};

const person = (id: string, text: string, ticketId?: string): ChatMessage => {
    const message: ChatMessage = { id, role: "person", at: 1000, text };

    return ticketId === undefined
        ? message
        : {
              ...message,
              decision: { kind: "accept", reason: "asked", ticketId },
          };
};

const ticket = (change: Partial<TicketRow> = {}): TicketRow => ({
    ...workingTicket(),
    id: "k-1",
    ...change,
});

interface World {
    capability?: Capability;
    conversation?: Conversation;
    steps?: Record<string, CallStep[]>;
    needs?: Need[];
    list?: {
        id: string;
        title: string;
        at: string;
        messages: number;
        open: number;
    }[];
}

/** A haumea that answers Ask's reads. `sent` holds what the page posted. */
const open = (hash: string, world: World = {}) => {
    const sent: string[] = [];

    stubApi(
        {
            "/api/ask": { enabled: true },
            "/api/ask/conversations": world.list ?? [],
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

    mountAt(hash, (route) => <Ask id={route.path[0]} />);

    return sent;
};

const composer = () =>
    screen.getByRole<HTMLElement>("textbox", {
        name: "Message to haumea",
    });

it("says that the offline rule model answers, with its syntax and messages that work here, and sends one", async () => {
    const user = userEvent.setup();
    const sent = open("#ask");

    const offers = within(
        await screen.findByRole("list", { name: "Messages that work here" })
    );

    expect(
        screen.getByText(/The offline rule model answers here: no model reads/)
    ).toBeTruthy();
    // The syntax is code, in the first screen and under the composer.
    expect(
        screen
            .getAllByText('call <tool> {"argument": "value"}')
            .map((element) => element.tagName)
    ).toEqual(["CODE", "CODE"]);
    // Each offer says what will happen: one runs, one asks first.
    expect(offers.getByText("runs at once")).toBeTruthy();
    expect(offers.getByText("asks for your approval first")).toBeTruthy();
    expect(
        screen.getByText(/2 tools may run, 1 has no tool permission/)
    ).toBeTruthy();
    // No sentence that only a model could answer is offered.
    expect(screen.queryByText("What are you working on right now?")).toBeNull();

    await user.click(offers.getByRole("button", { name: /call builds_echo/ }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatch(
        /^\/api\/ask\/send\?id=\S+ \{"text":"call builds_echo \{\\"text\\":\\"hello\\"\}"\}$/
    );
});

it("names the model that reads a message and offers plain questions, when a model answers", async () => {
    open("#ask", { capability: MODEL });

    expect(await screen.findByText(/reads your message\./)).toBeTruthy();
    expect(screen.getAllByText("gpt-5")[0]!.tagName).toBe("CODE");
    expect(
        screen.getByRole("button", {
            name: "What are you working on right now?",
        })
    ).toBeTruthy();
    expect(screen.queryByText(/offline rule model/)).toBeNull();
});

const step = (
    state: CallStep["state"],
    change: Partial<CallStep> = {}
): CallStep => ({
    id: `c-${state}`,
    tool: `builds_${state}`,
    input: '{"name":"HOME"}',
    state,
    ...change,
});

it("tells a refused call, a failed tool, arguments that did not fit and a call that waits apart, in haumea's words", async () => {
    const user = userEvent.setup();

    mount(
        <Steps
            steps={[
                step("refused", {
                    output: "The host's words for the agent.",
                    said: "No tool permission of the Policy names builds_refused, so haumea may not call it. Add one to let it run.",
                    policy: true,
                }),
                step("failed", { output: "no such job" }),
                step("invalid", {
                    output: 'SchemaError(Missing key at ["team"])',
                    said: "The argument team did not fit builds_invalid, so it did not run.",
                    field: "team",
                }),
                step("denied", {
                    output: "x",
                    said: "A person denied this call.",
                }),
                step("waiting"),
                step("done", { output: "/home/ada" }),
            ]}
        />
    );

    const items = screen.getAllByRole("listitem");
    const of = (index: number) => within(items[index]!);

    // The name of a tool is always code.
    for (const state of [
        "refused",
        "failed",
        "invalid",
        "denied",
        "waiting",
        "done",
    ])
        expect(screen.getByText(`builds_${state}`).tagName).toBe("CODE");

    // Refused: the Policy's reason, and the way to the tool permissions. The words for the agent stay below.
    expect(of(0).getByText("refused, did not run")).toBeTruthy();
    expect(
        of(0).getByText(/No tool permission of the Policy names/)
    ).toBeTruthy();
    expect(
        of(0)
            .getByRole("link", { name: "Tool permissions" })
            .getAttribute("href")
    ).toBe("#policy/tools");

    // Failed: the tool's own message, as code in the one red, and no link to the Policy.
    expect(of(1).getByText("ran and failed")).toBeTruthy();
    expect(of(1).getByText("no such job").className).toContain("font-mono");
    expect(of(1).getByText("no such job").className).toContain("text-fault");
    expect(of(1).queryByRole("link")).toBeNull();

    // Opened, a failed step shows the tool's error one more time, as its output: not twice.
    await user.click(of(1).getByRole("button", { name: /builds_failed/ }));
    expect(await of(1).findByText("Output: the tool's error")).toBeTruthy();
    expect(
        of(1)
            .getAllByText("no such job")
            .filter((element) => element.tagName === "PRE")
    ).toHaveLength(1);
    expect(of(1).getAllByText("no such job")).toHaveLength(2);

    // Invalid input names the field.
    expect(of(2).getByText(/The argument team did not fit/)).toBeTruthy();
    // A denial is said one time in the step: by the sentence, not also by the word.
    expect(of(3).getByText("did not run")).toBeTruthy();
    expect(of(3).getByText("A person denied this call.")).toBeTruthy();
    expect(of(3).queryByText(/denied, did not run/)).toBeNull();
    expect(of(4).getByText("waits for your approval")).toBeTruthy();
    expect(of(5).getByText("answered")).toBeTruthy();

    // A step opens to its input and its output.
    expect(of(5).queryByText('{"name":"HOME"}')).toBeNull();
    await user.click(of(5).getByRole("button", { name: /builds_done/ }));
    expect(await of(5).findByText('{"name":"HOME"}')).toBeTruthy();
    expect(of(5).getAllByText("/home/ada").at(-1)!.tagName).toBe("PRE");
});

it("puts the calls of a piece of work under the message that started it, and its question at haumea's message", async () => {
    open("#ask/c1", {
        conversation: {
            id: "c1",
            messages: [
                person("m1", "call builds_fail {}", "k-1"),
                {
                    id: "m2",
                    role: "haumea",
                    at: 2000,
                    text: "builds_fail did not run, or it failed: no such job",
                    purpose: "attention",
                    ticketId: "k-1",
                },
            ],
            tickets: [
                ticket({
                    waiting: { on: "person", action: "answer: builds_fail" },
                }),
            ],
            evaluating: false,
        },
        steps: {
            "k-1": [
                step("failed", { tool: "builds_fail", output: "no such job" }),
            ],
        },
        needs: [
            {
                ticketId: "k-1",
                title: "call builds_fail {}",
                conversation: "c1",
                elsewhere: [],
                kind: "question",
                key: "k-1:q",
                text: "builds_fail did not run, or it failed: no such job",
                failed: false,
                at: "2026-12-01T10:00:00.000Z",
            },
        ],
    });

    const log = within(await screen.findByRole("log", { name: "Messages" }));
    const calls = await log.findByRole("list", { name: "Tool calls" });

    expect(within(calls).getByText("ran and failed")).toBeTruthy();
    // The question is the family's block, and the composer answers it: the page says whose turn it is.
    expect(
        await log.findByRole("group", {
            name: "Question of call builds_fail {}",
        })
    ).toBeTruthy();
    expect(log.getByText("Waits for your answer, below")).toBeTruthy();
    expect(screen.getByText("Waits for you")).toBeTruthy();
    expect(composer().getAttribute("aria-placeholder")).toBe("Answer haumea");
    expect(screen.queryByText("haumea is working")).toBeNull();
});

it("says a denied call one time in its step and one time in the answered Approval, and nowhere else", async () => {
    const question =
        "builds_env did not run, or it failed: A person denied the call.";

    open("#ask/c1", {
        conversation: {
            id: "c1",
            messages: [
                person("m1", 'call builds_env {"name":"PATH"}', "k-1"),
                {
                    id: "m2",
                    role: "haumea",
                    at: 2000,
                    text: "Approve builds_env?",
                    purpose: "approval",
                    ticketId: "k-1",
                    approval: {
                        id: "k-1:c1",
                        tool: "builds_env",
                        summary: "name=PATH",
                        state: "deny",
                    },
                },
                {
                    id: "m3",
                    role: "haumea",
                    at: 3000,
                    text: question,
                    purpose: "attention",
                    ticketId: "k-1",
                },
            ],
            tickets: [
                ticket({
                    waiting: { on: "person", action: "answer: builds_env" },
                }),
            ],
            evaluating: false,
        },
        steps: {
            "k-1": [
                step("denied", {
                    tool: "builds_env",
                    output: "A person denied the call.",
                    said: "A person denied this call.",
                }),
            ],
        },
        needs: [
            {
                ticketId: "k-1",
                title: "Run builds_env (name=PATH)",
                conversation: "c1",
                elsewhere: [],
                kind: "question",
                key: "k-1:q",
                text: question,
                failed: false,
                at: "2026-12-01T10:00:00.000Z",
            },
        ],
    });

    const log = await screen.findByRole("log", { name: "Messages" });

    // The work still waits for the person, and says what it needs in one line.
    expect(
        await within(log).findByText(
            "The agent stopped. Say what it should do instead, below"
        )
    ).toBeTruthy();
    // The step and the answered Approval: two places, and no bubble or question that says it again.
    expect(within(log).getByText("A person denied this call.")).toBeTruthy();
    expect(within(log).getByText("denied")).toBeTruthy();
    expect(log.textContent?.match(/denied/gi)).toHaveLength(2);
    expect(within(log).queryByText(question)).toBeNull();

    // The agent's own words are one level below.
    await userEvent.setup().click(
        within(log).getByRole("button", {
            name: "What the agent wrote when it stopped",
        })
    );
    expect(
        await within(log).findByText(/A person denied the call\./)
    ).toBeTruthy();
});

it("says that haumea is working while its agent runs, and nothing when nobody's turn it is", async () => {
    open("#ask/c1", {
        conversation: {
            id: "c1",
            messages: [person("m1", "Is checkout ok?", "k-1")],
            tickets: [ticket({ waiting: { on: "worker", action: "work" } })],
            evaluating: false,
        },
    });

    expect(await screen.findByText("haumea is working")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Thinking");
    expect(screen.queryByText("Waits for you")).toBeNull();

    cleanup();
    clearClients();
    open("#ask/c1", {
        conversation: {
            id: "c1",
            messages: [person("m1", "Is checkout ok?", "k-1")],
            tickets: [
                ticket({
                    open: false,
                    waiting: { on: "none", action: "ended completed" },
                }),
            ],
            evaluating: false,
        },
    });

    await within(await screen.findByRole("log")).findByText("Is checkout ok?");
    expect(screen.queryByText("haumea is working")).toBeNull();
    expect(screen.queryByText("Waits for you")).toBeNull();
    // Ended work is one count, however many pieces ended.
    expect(screen.getByText("1 ended piece of work")).toBeTruthy();
});

const talked: Conversation = {
    id: "c1",
    messages: [
        person("m1", "call builds_echo {}"),
        person("m2", "the second message"),
    ],
    tickets: [],
    evaluating: false,
};

it("sends with Enter, makes a line with Shift and Enter, and brings the last messages back with Up", async () => {
    const user = userEvent.setup();
    const sent = open("#ask/c1", { conversation: talked });

    await within(await screen.findByRole("log")).findByText(
        "the second message"
    );

    await user.click(composer());
    await user.keyboard("{ArrowUp}");
    expect(typed(composer())).toBe("the second message");
    await user.keyboard("{ArrowUp}");
    expect(typed(composer())).toBe("call builds_echo {}");
    // Down comes back, past the newest to what was being typed: nothing.
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(typed(composer())).toBe("");

    await user.keyboard("one{Shift>}{Enter}{/Shift}two");
    expect(typed(composer())).toBe("one\ntwo");
    expect(sent).toEqual([]);

    await user.keyboard("{Enter}");
    await waitFor(() =>
        expect(sent).toEqual(['/api/ask/send?id=c1 {"text":"one\\ntwo"}'])
    );
    await waitFor(() => expect(typed(composer())).toBe(""));
});

it("focuses the composer with a slash, leaves it with Escape, and lists the keys of Ask", async () => {
    const user = userEvent.setup();

    open("#ask/c1", { conversation: talked });
    await within(await screen.findByRole("log")).findByText(
        "the second message"
    );

    expect(document.activeElement).toBe(document.body);
    await user.keyboard("/");
    expect(document.activeElement).toBe(composer());
    // The slash went to the shortcut, not into the message.
    expect(typed(composer())).toBe("");

    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(document.body);

    // The list of the keys is read while the cursor is in no field, as when a person presses `?`.
    expect(registered().map((row) => row.does)).toEqual(
        expect.arrayContaining([
            "Write a message (in Ask)",
            "Leave the message field (in Ask)",
            "Edit your last message again (in Ask)",
        ])
    );

    // From the page, Up goes to the composer with the last message in it.
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(composer());
    expect(typed(composer())).toBe("the second message");
});

it("keeps the draft of a conversation over a reload", async () => {
    const user = userEvent.setup();
    const first = open("#ask/c1", { conversation: talked });

    await within(await screen.findByRole("log")).findByText(
        "the second message"
    );
    await user.type(composer(), "half a thought");
    expect(first).toEqual([]);

    // A reload: the page is gone, the session is not.
    cleanup();
    clearClients();
    open("#ask/c1", { conversation: talked });

    await within(await screen.findByRole("log")).findByText(
        "the second message"
    );
    expect(typed(composer())).toBe("half a thought");
});

it("leaves a person who reads older messages where they are, and offers one jump to what arrived", async () => {
    const user = userEvent.setup();
    let messages = [person("m1", "the first message")];

    stubApi(
        { "/api/ask": { enabled: true }, "/api/ask/conversations": [] },
        {
            "/api/ask/conversation?id=c1": () =>
                Response.json({
                    id: "c1",
                    messages,
                    tickets: [],
                    evaluating: false,
                }),
            "/api/needs": () => Response.json([]),
            "/api/ask/steps?id=c1": () => Response.json({}),
            "/api/ask/capability": () => Response.json(RULES),
        }
    );

    const { client } = mount(<Ask id="c1" />);
    const log = await screen.findByRole("log");

    await within(log).findByText("the first message");

    const scroller = log.parentElement!;
    const moved = vi.fn();

    scroller.scrollTo = moved;
    Object.defineProperties(scroller, {
        scrollHeight: { configurable: true, value: 2000 },
        clientHeight: { configurable: true, value: 500 },
        scrollTop: { configurable: true, writable: true, value: 100 },
    });
    // The person scrolled up: they are far from the end.
    fireEvent.scroll(scroller);

    messages = [...messages, person("m2", "a message that arrived")];
    await act(() =>
        client.invalidateQueries({ queryKey: ["conversation", "c1"] })
    );
    await within(log).findByText("a message that arrived");

    expect(moved).not.toHaveBeenCalled();

    const jump = await screen.findByRole("button", { name: "1 new message" });

    await user.click(jump);
    expect(moved).toHaveBeenCalledWith(expect.objectContaining({ top: 2000 }));
    expect(screen.queryByRole("button", { name: /new message/ })).toBeNull();

    // At the end again, what arrives is followed and no jump is offered.
    messages = [...messages, person("m3", "one more")];
    await act(() =>
        client.invalidateQueries({ queryKey: ["conversation", "c1"] })
    );
    await within(log).findByText("one more");
    expect(moved).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: /new message/ })).toBeNull();
});

it("has a conversation switcher and New in the header, and finds a conversation by its words", async () => {
    const user = userEvent.setup();

    const list = [
        {
            id: "c1",
            title: "Deploy payments",
            at: "2026-12-01T10:00:00.000Z",
            messages: 2,
            open: 1,
        },
        {
            id: "c2",
            title: "Restart the worker",
            at: "2026-12-01T09:00:00.000Z",
            messages: 2,
            open: 0,
        },
    ];

    // jsdom has no layout: the sheet measures itself with an observer that never reports here.
    vi.stubGlobal(
        "ResizeObserver",
        class {
            observe() {}

            unobserve() {}

            disconnect() {}
        }
    );

    open("#ask/c1", { conversation: talked, list });

    const header = within(
        (
            await screen.findByRole("region", { name: "The conversation" })
        ).querySelector("header")!
    );

    // The name of the conversation is the control that switches; New stands beside it.
    const switcher = await header.findByRole("button", {
        name: "Switch conversation. Now: Deploy payments",
    });

    expect(
        header
            .getByRole("link", { name: "New conversation" })
            .getAttribute("href")
    ).toBe("#ask");

    await user.click(switcher);

    const sheet = within(
        await screen.findByRole("dialog", { name: "Conversations" })
    );

    // A row is a link, so a middle click opens the conversation in a new tab; it is still an option of the
    // list, which the arrow keys move through.
    const row = sheet.getByRole("option", { name: /Restart the worker/ });

    expect(row.tagName).toBe("A");
    expect(row.getAttribute("href")).toBe("#ask/c2");

    await user.click(row);
    await waitFor(() => expect(location.hash).toBe("#ask/c2"));

    expect(found(list, "worker").map((entry) => entry.id)).toEqual(["c2"]);
    expect(found(list, "")).toHaveLength(2);
    expect(found(list, "zzz")).toEqual([]);
});
