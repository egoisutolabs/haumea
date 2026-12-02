// @vitest-environment jsdom
// Owns checks of the blocks a person answers in words, wherever they show: a question is on the page whole and
// readable, with its answer field in place; a long one opens with "Show all"; one need takes one answer however
// often Send is pressed and however many blocks show it; and the Overview's inbox uses the same block.
import "./popup-environment";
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
import { NeededBlock } from "@/components/needed";
import { ConfirmBlock, QuestionBlock } from "@/components/question";
import { toast } from "@/components/ui/toast";
import type { ConfirmNeed, QuestionNeed } from "@/lib/api/answers";
import { Queue } from "@/views/overview/queue";
import { WorkDetail } from "@/components/work/detail";
import {
    bareTicket,
    clearClients,
    mount,
    workingTicket,
} from "./support/dashboard";

afterEach(() => {
    act(() => toast.dismiss());
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
    sessionStorage.clear();
});

const OFFLINE =
    'This is the offline rule model: no real model reads your message. Type: call <tool> {"argument": "value"}. Tools here: activity_counts, on_call_lookup, todo, builds_echo.';

const question = (change: Partial<QuestionNeed> = {}): QuestionNeed => ({
    ticketId: "k-1",
    title: "Deploy payments",
    conversation: "c1",
    elsewhere: [],
    kind: "question",
    key: "k-1:question:1",
    text: "Shall I wait for Friday, or deploy to staging only?",
    failed: false,
    at: "2026-12-01T10:05:00.000Z",
    ...change,
});

const confirm: ConfirmNeed = {
    ticketId: "k-2",
    title: "Restart the worker",
    conversation: "c2",
    elsewhere: [],
    kind: "confirm",
    key: "k-2:confirm:1",
    text: "Restarted the worker [1].",
    asks: "ci:build-main did not confirm this result in time. Is it fixed?",
    at: "2026-12-01T10:35:00.000Z",
};

/** A haumea whose answer to a POST waits until the test gives it. Reads answer `needs`. */
const stub = (needs: object[] = []) => {
    const posts: string[] = [];
    let answer: (response: Response) => void = () => undefined;

    vi.stubGlobal(
        "fetch",
        vi.fn((path: string, init?: RequestInit) => {
            if (init?.method === "POST") {
                posts.push(`${path} ${String(init.body)}`);

                return new Promise<Response>((resolve) => {
                    answer = resolve;
                });
            }

            return Promise.resolve(Response.json(needs));
        })
    );

    return { posts, answer: (response: Response) => answer(response) };
};

const field = (title: string) =>
    screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: `Your answer to ${title}`,
    });

it("sends one answer for Enter and two presses of Send, and shows the answer in place of the field", async () => {
    const haumea = stub();
    const user = userEvent.setup();

    mount(<QuestionBlock need={question()} />);

    // The question is on the page whole.
    expect(
        screen.getByText("Shall I wait for Friday, or deploy to staging only?")
    ).toBeTruthy();

    await user.type(field("Deploy payments"), "Staging only.{Enter}");

    const send = screen.getByRole("button", { name: "Send" });

    await waitFor(() => expect(send.hasAttribute("disabled")).toBe(true));
    await user.dblClick(send);

    expect(haumea.posts).toEqual([
        '/api/ticket/answer?id=k-1 {"text":"Staging only."}',
    ]);

    haumea.answer(Response.json({ done: true }));

    expect(await screen.findByText("Answer sent")).toBeTruthy();
    expect(screen.getByText("Staging only.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
});

it("makes a new line with Shift and Enter, and sends nothing for an empty answer", async () => {
    const haumea = stub();
    const user = userEvent.setup();

    mount(<QuestionBlock need={question()} />);

    await user.type(field("Deploy payments"), "{Enter}");
    expect(haumea.posts).toEqual([]);
    expect(
        screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")
    ).toBe(true);

    await user.type(field("Deploy payments"), "one{Shift>}{Enter}{/Shift}two");
    expect(field("Deploy payments").value).toBe("one\ntwo");
    expect(haumea.posts).toEqual([]);
});

it("sends one answer when the same question shows in two places and a person answers in both", async () => {
    const haumea = stub();
    const user = userEvent.setup();

    const twice = question({ key: "k-1:twice" });

    mount(
        <>
            <QuestionBlock need={twice} />
            <QuestionBlock need={twice} />
        </>
    );

    const [first, second] = screen.getAllByRole<HTMLTextAreaElement>("textbox");

    // The two blocks hold the same draft: it is the answer to one need.
    await user.type(first!, "Go on.");
    expect(second!.value).toBe("Go on.");

    const [send, other] = screen.getAllByRole("button", { name: "Send" });

    await user.click(send!);
    await waitFor(() => expect(other!.hasAttribute("disabled")).toBe(true));
    await user.click(other!);

    expect(haumea.posts).toHaveLength(1);
});

it("says why an answer was not taken and keeps what the person wrote", async () => {
    const haumea = stub();
    const user = userEvent.setup();

    // Each test asks its own need: an answer on its way holds its need until haumea answers.
    mount(<QuestionBlock need={question({ key: "k-1:refused" })} />);

    await user.type(field("Deploy payments"), "Go on.{Enter}");
    await waitFor(() => expect(haumea.posts).toHaveLength(1));
    haumea.answer(
        Response.json({
            done: false,
            why: "This work does not wait for an answer now.",
        })
    );

    expect(
        await screen.findByText("This work does not wait for an answer now.")
    ).toBeTruthy();
    expect(field("Deploy payments").value).toBe("Go on.");
    await waitFor(() =>
        expect(field("Deploy payments").hasAttribute("disabled")).toBe(false)
    );
});

it("keeps the draft of an answer over a reload, and a later question of the same work starts empty", async () => {
    stub();

    const user = userEvent.setup();
    const first = mount(<QuestionBlock need={question()} />);

    await user.type(field("Deploy payments"), "half an answer");
    first.unmount();

    mount(<QuestionBlock need={question()} />);
    expect(field("Deploy payments").value).toBe("half an answer");

    cleanup();
    mount(<QuestionBlock need={question({ key: "k-1:question:2" })} />);
    expect(field("Deploy payments").value).toBe("");
});

it("shows the start of a long question, and all of it after Show all", async () => {
    stub();

    const user = userEvent.setup();

    const long = Array.from({ length: 12 }, (_, n) => `Step ${n + 1}.`).join(
        "\n\n"
    );

    mount(<QuestionBlock need={question({ text: long })} />);

    const open = screen.getByRole("button", { name: "Show all" });

    expect(open.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-clamped]")).not.toBeNull();
    // The whole text is in the page from the start: the browser's find reaches it.
    expect(screen.getByText("Step 12.")).toBeTruthy();

    await user.click(open);

    expect(document.querySelector("[data-clamped]")).toBeNull();
    expect(
        screen
            .getByRole("button", { name: "Show less" })
            .getAttribute("aria-expanded")
    ).toBe("true");

    cleanup();
    mount(<QuestionBlock need={question()} />);
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
});

it("has no field for a question that was asked outside Ask, and says where to answer", () => {
    stub();

    const { conversation: _none, ...elsewhere } = question({
        elsewhere: ["teams"],
    });

    mount(<QuestionBlock need={elsewhere} />);

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
        screen.getByText(/Answer it where it was asked: teams\./)
    ).toBeTruthy();
});

it("confirms a result with one press, and turns the other answers off", async () => {
    const haumea = stub();
    const user = userEvent.setup();

    mount(<ConfirmBlock need={confirm} />);

    expect(
        screen.getByText(
            "ci:build-main did not confirm this result in time. Is it fixed?"
        )
    ).toBeTruthy();
    expect(screen.getByText("Restarted the worker [1].")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Yes, it is fixed" }));
    await waitFor(() =>
        expect(
            screen
                .getByRole("button", { name: "No, not fixed" })
                .hasAttribute("disabled")
        ).toBe(true)
    );
    await user.click(screen.getByRole("button", { name: "No, not fixed" }));

    expect(haumea.posts).toEqual([
        '/api/ticket/answer?id=k-2 {"text":"Yes, it is fixed."}',
    ]);
});

it("shows an Approval, a question and a confirmation as one family, each a group a person answers", () => {
    stub();

    mount(
        <>
            <NeededBlock
                need={{
                    ticketId: "k-3",
                    title: "Read HOME",
                    elsewhere: [],
                    kind: "approval",
                    key: "ap-1",
                    approval: {
                        id: "ap-1",
                        ticketId: "k-3",
                        tool: "builds_env",
                        summary: "name=HOME",
                        conversation: "c3",
                        elsewhere: [],
                    },
                }}
            />
            <NeededBlock need={question()} />
            <NeededBlock need={confirm} />
        </>
    );

    expect(
        screen.getAllByRole("group").map((group) => group.dataset["slot"])
    ).toEqual(["approval", "question", "confirm"]);
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();

    // A browser agent that drives the page never answers for the person: each answer is marked.
    for (const group of screen.getAllByRole("group"))
        expect(group.querySelector("[data-agent-confirm]")).not.toBeNull();
});

it("says in Ask that the composer under the conversation is the answer field", () => {
    stub();

    mount(<NeededBlock need={question()} field="below" />);

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Waits for your answer, below")).toBeTruthy();
});

it("shows a question whole in the Overview's inbox, with its answer field and no cut sentence", async () => {
    const haumea = stub([
        question({ text: OFFLINE, title: "Work k-1", key: "k-1:inbox" }),
    ]);

    const user = userEvent.setup();

    mount(
        <Queue
            counts={{ failed: 0, decisions: 1, late: 0, total: 1 }}
            items={[
                {
                    id: "k-1",
                    type: "work",
                    title: "Work k-1",
                    reason: {
                        kind: "question",
                        group: "decision",
                        said: "The agent stopped and asks.",
                        since: 0,
                        late: false,
                        actions: ["answer"],
                    },
                    row: {
                        ...workingTicket(),
                        id: "k-1",
                        title: "Work k-1",
                        waiting: {
                            on: "person",
                            // What the list of work holds: the first 120 characters of the first line.
                            action: `answer: ${OFFLINE.slice(0, 120)}`,
                        },
                    },
                },
            ]}
        />
    );

    const item = within(
        await screen.findByRole("group", { name: "Question of Work k-1" })
    );

    // The end of the question is there, and the tools in it are code.
    expect(item.getByText("builds_echo").tagName).toBe("CODE");
    expect(item.getByText(/no real model reads your message/)).toBeTruthy();
    expect(screen.queryByText(/A person must answer/)).toBeNull();
    expect(screen.queryByText("Answer it in the work")).toBeNull();

    fireEvent.change(field("Work k-1"), {
        target: { value: 'call builds_echo {"text":"hi"}' },
    });
    await user.click(item.getByRole("button", { name: "Send" }));

    expect(haumea.posts).toEqual([
        '/api/ticket/answer?id=k-1 {"text":"call builds_echo {\\"text\\":\\"hi\\"}"}',
    ]);
});

it("answers a question under Needed now on the page of the work, with the same block", async () => {
    const asked = question({ key: "k-1:detail", title: "Work k-1" });

    vi.stubGlobal(
        "fetch",
        vi.fn((path: string) =>
            Promise.resolve(
                path === "/api/needs"
                    ? Response.json([asked])
                    : path === "/api/ticket?id=k-1"
                      ? Response.json({
                            ...bareTicket({
                                ...workingTicket(),
                                id: "k-1",
                                waiting: {
                                    on: "person",
                                    action: "answer: Shall I wait",
                                },
                            }),
                            conversation: "c1",
                        })
                      : Response.json({ error: "no" }, { status: 500 })
            )
        )
    );

    mount(<WorkDetail id="k-1" />);

    const block = within(
        await screen.findByRole("group", { name: "Question of Work k-1" })
    );

    expect(
        block.getByText("Shall I wait for Friday, or deploy to staging only?")
    ).toBeTruthy();
    expect(block.getByRole("button", { name: "Send" })).toBeTruthy();
    // The link that sent a person to another page to answer is gone.
    expect(screen.queryByText("Answer in the conversation")).toBeNull();
});
