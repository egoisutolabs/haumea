// @vitest-environment jsdom
// Owns checks of the one Approval block, in Ask and wherever else it shows: Approve and Deny turn off while the
// answer is sent, a second click sends nothing, two blocks of one Approval send one answer, the result shows as a
// notice, and a request that was asked outside Ask has no button.
import "./popup-environment";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ApprovalBlock } from "@/components/approval";
import { toast } from "@/components/ui/toast";
import type { Conversation } from "@/lib/api";
import { Ask } from "@/views/ask";
import { clearClients, mount } from "./support/dashboard";

afterEach(() => {
    act(() => toast.dismiss());
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
});

const conversation: Conversation = {
    id: "c1",
    messages: [
        {
            id: "m1",
            role: "haumea",
            at: 1000,
            text: "I want to restart the worker.",
            purpose: "approval",
            approval: {
                id: "ap-1",
                tool: "restart_service",
                summary: "service=worker",
                state: "pending",
            },
        },
    ],
    tickets: [],
    evaluating: false,
};

/** A haumea whose answer to the Approval waits until the test gives it. */
const stub = () => {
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

            // This haumea does not say what Ask can do: the page shows the conversation without it.
            if (path === "/api/ask/capability")
                return Promise.resolve(
                    Response.json({ error: "no" }, { status: 500 })
                );

            return Promise.resolve(
                Response.json(
                    path === "/api/ask"
                        ? { enabled: true }
                        : path === "/api/ask/conversations" ||
                            path === "/api/needs"
                          ? []
                          : path.startsWith("/api/ask/steps")
                            ? {}
                            : conversation
                )
            );
        })
    );

    return { posts, answer: (response: Response) => answer(response) };
};

it("sends one answer for two clicks on Approve, turns both buttons off, and says Approved", async () => {
    const haumea = stub();
    const user = userEvent.setup();

    mount(<Ask id="c1" />);

    const approve = await screen.findByRole("button", { name: "Approve" });
    const deny = screen.getByRole("button", { name: "Deny" });

    await user.dblClick(approve);
    await waitFor(() => expect(approve.hasAttribute("disabled")).toBe(true));
    expect(deny.hasAttribute("disabled")).toBe(true);
    await user.click(deny);

    expect(haumea.posts).toEqual([
        '/api/ask/approval?id=c1 {"approvalId":"ap-1","verdict":"approve"}',
    ]);

    haumea.answer(Response.json({ done: true }));
    // The notice says what happens now, and so does the block: no button is left to send a second answer.
    expect(await screen.findByText(/^Approved: \S+ runs$/)).toBeTruthy();
    expect(await screen.findByText(/^Approved · \S+ runs$/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
});

it("sends one answer when the same Approval shows in two places and a person presses both", async () => {
    const haumea = stub();
    const user = userEvent.setup();

    const approval = {
        id: "ap-twice",
        tool: "restart_service",
        summary: "service=worker",
    };

    mount(
        <>
            <ApprovalBlock approval={approval} conversation="c1" />
            <ApprovalBlock approval={approval} conversation="c1" />
        </>
    );

    const [first, second] = screen.getAllByRole("button", { name: "Approve" });

    await user.click(first!);
    await waitFor(() => expect(second!.hasAttribute("disabled")).toBe(true));
    await user.click(second!);

    expect(haumea.posts).toHaveLength(1);
});

it("shows the tool and its arguments as code, and no button for a request that was asked outside Ask", () => {
    stub();

    mount(
        <ApprovalBlock
            approval={{
                id: "ap-2",
                tool: "deploy_service",
                summary: "env=prod",
            }}
            elsewhere={["teams"]}
        />
    );

    expect(screen.getByText("deploy_service").tagName).toBe("CODE");
    expect(screen.getByText("env=prod").tagName).toBe("CODE");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(
        screen.getByText(/Answer it where it was asked: teams\./)
    ).toBeTruthy();
});

it("says why a Deny was not taken, and lets the person answer again", async () => {
    const haumea = stub();
    const user = userEvent.setup();

    mount(<Ask id="c1" />);

    const deny = await screen.findByRole("button", { name: "Deny" });

    // Deny asks first: what it does is said before the press, and a reason can go with it.
    await user.click(deny);
    expect(
        await screen.findByText(
            /^Deny: the call does not run\. The agent is told and may propose something else or stop\./,
            { selector: "[role=dialog] p" }
        )
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Deny the call" }));
    await waitFor(() => expect(deny.hasAttribute("disabled")).toBe(true));
    expect(haumea.posts).toEqual([
        '/api/ask/approval?id=c1 {"approvalId":"ap-1","verdict":"deny"}',
    ]);
    haumea.answer(
        Response.json({ done: false, why: "Only an allowed person answers." })
    );
    expect(
        await screen.findByText("Only an allowed person answers.")
    ).toBeTruthy();
    await waitFor(() => expect(deny.hasAttribute("disabled")).toBe(false));
});

it("shows an answered Approval as one line with its answer, and no button", () => {
    stub();

    mount(
        <ApprovalBlock
            approval={{
                id: "ap-3",
                tool: "builds_env",
                summary: "name=HOME",
                state: "approve",
            }}
            conversation="c1"
        />
    );

    const block = screen.getByRole("group", {
        name: "Approval for builds_env",
    });

    // What was asked and the answer stand side by side, where the buttons were.
    expect(block.textContent).toBe(
        "Asked to runbuilds_envwithname=HOMEapproved"
    );
    expect(screen.queryByRole("button")).toBeNull();
});
