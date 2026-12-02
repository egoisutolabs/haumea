// @vitest-environment jsdom
// Tests of the tool rules in the Policy editor: what a person types becomes the rule they meant or changes
// nothing, a rule moves by the keyboard, by its buttons and by a drag, each rule says which connected tools it
// matches and when it never applies, and a connected tool that no rule covers gets one with one press.
import "./popup-environment";
import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PolicyConfig } from "@/lib/api";
import type { PolicyReview } from "@/lib/api/policy-review";
import { ToolsPart } from "@/views/policy/tools";
import { policyReview } from "./support/dashboard";

const staging: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: {},
    tools: [
        { tool: "jenkins_build", tier: "auto", args: { job: "*-staging" } },
    ],
};

const three: PolicyConfig = {
    ...staging,
    tools: [
        { tool: "builds_*", tier: "read" },
        { tool: "builds_env", tier: "confirm" },
        { tool: "jira_create", tier: "deny" },
    ],
};

const coverage = (tools: PolicyReview["tools"]["rules"]) =>
    policyReview({
        tools: {
            rules: tools,
            uncovered: ["mail_send"],
            known: ["builds_echo", "builds_env", "mail_send"],
        },
    });

afterEach(() => {
    cleanup();
    location.hash = "";
});

/** The section with a draft that it changes itself, as the editor holds it. */
const Editor = ({
    start,
    review = policyReview(),
    onChange,
}: {
    start: PolicyConfig;
    review?: PolicyReview;
    onChange?: (policy: PolicyConfig) => void;
}) => {
    const [policy, setPolicy] = useState(start);

    return (
        <ToolsPart
            policy={policy}
            review={review}
            fresh
            change={(next) => {
                setPolicy(next);
                onChange?.(next);
            }}
        />
    );
};

const patterns = () =>
    screen
        .getAllByLabelText<HTMLInputElement>("Tool or pattern")
        .map((field) => field.value);

describe("the tool rules of the Policy editor", () => {
    it("keeps a rule's argument conditions while the new text has a mistake, and says so at the field", async () => {
        const change = vi.fn();
        const user = userEvent.setup();

        render(<Editor start={staging} onChange={change} />);

        const args = screen.getByLabelText("Only when the arguments match");

        await user.clear(args);
        change.mockClear();
        await user.type(args, "branch:main");

        // A text with a mistake must not make the rule match any arguments.
        expect(change).not.toHaveBeenCalled();
        expect(args.getAttribute("aria-invalid")).toBe("true");
        expect(
            (await screen.findAllByText(/^Not applied/))[0]?.textContent
        ).toContain("any arguments");
    });

    it("takes valid conditions as a person types them, and an empty text as any arguments", async () => {
        const change = vi.fn();
        const user = userEvent.setup();

        render(<Editor start={staging} onChange={change} />);

        const args = screen.getByLabelText("Only when the arguments match");

        await user.clear(args);
        expect(change).toHaveBeenLastCalledWith({
            ...staging,
            tools: [{ tool: "jenkins_build", tier: "auto" }],
        });

        await user.type(args, "job=*-prod, branch=main");
        expect(change).toHaveBeenLastCalledWith({
            ...staging,
            tools: [
                {
                    tool: "jenkins_build",
                    tier: "auto",
                    args: { job: "*-prod", branch: "main" },
                },
            ],
        });
        expect(args.getAttribute("aria-invalid")).not.toBe("true");
    });

    it("says that haumea can call no tool when there is no rule, and adds a rule that asks a person", async () => {
        const change = vi.fn();
        const user = userEvent.setup();

        render(<Editor start={{ ...staging, tools: [] }} onChange={change} />);

        expect(
            screen.getByText(/^No tool rule: haumea can call no tool/)
        ).toBeTruthy();

        await user.click(
            screen.getByRole("button", { name: "Add a tool rule" })
        );

        expect(change).toHaveBeenCalledWith({
            ...staging,
            tools: [{ tool: "", tier: "confirm" }],
        });
    });

    it("offers the tier as one choice of four, with the plain name of the chosen one beside it", async () => {
        const change = vi.fn();
        const user = userEvent.setup();

        render(<Editor start={three} onChange={change} />);

        const tier = screen.getByRole("radiogroup", { name: "Tier of rule 2" });

        expect(
            within(tier)
                .getAllByRole("radio")
                .map((choice) => choice.textContent)
        ).toEqual(["May read", "May run", "Asks a person", "Never"]);
        // The name the Policy file records is one hover away, on the choice itself.
        expect(
            within(tier)
                .getAllByRole("radio")
                .map((choice) =>
                    choice.querySelector("[title]")?.getAttribute("title")
                )
        ).toEqual([
            "read in the Policy file",
            "auto in the Policy file",
            "confirm in the Policy file",
            "deny in the Policy file",
        ]);

        const row = screen.getAllByRole("listitem")[1];

        expect(row?.textContent).toContain("asks a person each time");

        await user.click(within(tier).getByRole("radio", { name: "May run" }));

        expect(change).toHaveBeenLastCalledWith({
            ...three,
            tools: [
                three.tools[0],
                { tool: "builds_env", tier: "auto" },
                three.tools[2],
            ],
        });
        expect(screen.getAllByRole("listitem")[1]?.textContent).toContain(
            "may run"
        );
    });

    it("moves a rule with the arrow keys on its handle, to either end with Home and End, and says where it went", async () => {
        const user = userEvent.setup();

        render(<Editor start={three} />);

        const handle = screen.getByRole("button", {
            name: /^Rule 3 of 3: drag it/,
        });

        handle.focus();
        await user.keyboard("{ArrowUp}");
        expect(patterns()).toEqual(["builds_*", "jira_create", "builds_env"]);
        expect(
            screen
                .getByText("Rule 3 moved to position 2 of 3.")
                .getAttribute("role")
        ).toBe("status");
        // The focus stays on the rule that moved, so the next key moves it again.
        expect(document.activeElement?.getAttribute("aria-label")).toMatch(
            /^Rule 2 of 3/
        );

        await user.keyboard("{Home}");
        expect(patterns()).toEqual(["jira_create", "builds_*", "builds_env"]);

        await user.keyboard("{ArrowUp}");
        expect(patterns()).toEqual(["jira_create", "builds_*", "builds_env"]);

        await user.keyboard("{End}");
        expect(patterns()).toEqual(["builds_*", "builds_env", "jira_create"]);
    });

    it("moves a rule with its buttons and removes one, and the first rule cannot go earlier", async () => {
        const user = userEvent.setup();

        render(<Editor start={three} />);

        expect(
            screen.getByRole("button", { name: "Try rule 1 earlier" })
        ).toHaveProperty("disabled", true);
        expect(
            screen.getByRole("button", { name: "Try rule 3 later" })
        ).toHaveProperty("disabled", true);

        await user.click(
            screen.getByRole("button", { name: "Try rule 2 earlier" })
        );
        expect(patterns()).toEqual(["builds_env", "builds_*", "jira_create"]);

        await user.click(screen.getByRole("button", { name: "Remove rule 2" }));
        expect(patterns()).toEqual(["builds_env", "jira_create"]);
    });

    it("keeps a text with a mistake at its rule when the rule moves", async () => {
        const user = userEvent.setup();

        render(<Editor start={three} />);

        const [, second] = screen.getAllByLabelText(
            "Only when the arguments match"
        );

        if (second === undefined) throw new Error("no second rule");

        await user.type(second, "name");
        await user.click(
            screen.getByRole("button", { name: "Try rule 2 earlier" })
        );

        const fields = screen.getAllByLabelText<HTMLInputElement>(
            "Only when the arguments match"
        );

        expect(fields.map((field) => field.value)).toEqual(["name", "", ""]);
        expect(fields[0]?.getAttribute("aria-invalid")).toBe("true");
    });

    it("drops a dragged rule where the pointer lifts, and puts it back on Escape", async () => {
        vi.spyOn(
            HTMLElement.prototype,
            "getBoundingClientRect"
        ).mockImplementation(function box(this: HTMLElement) {
            const row = this.closest("[data-row]");

            const at =
                row === null
                    ? 0
                    : [...document.querySelectorAll("[data-row]")].indexOf(row);

            return new DOMRect(0, at * 100, 600, 100);
        });
        HTMLElement.prototype.setPointerCapture ??= () => undefined;
        HTMLElement.prototype.releasePointerCapture ??= () => undefined;
        HTMLElement.prototype.hasPointerCapture ??= () => false;

        render(<Editor start={three} />);

        const drag = async (to: number, end: () => void) => {
            const handle = screen.getByRole("button", {
                name: /^Rule 3 of 3: drag it/,
            });

            fireEvent.pointerDown(handle, {
                button: 0,
                pointerId: 1,
                clientX: 10,
                clientY: 250,
            });
            fireEvent.pointerMove(handle, {
                pointerId: 1,
                clientX: 10,
                clientY: 200,
            });
            fireEvent.pointerMove(handle, {
                pointerId: 1,
                clientX: 10,
                clientY: to,
            });
            await act(() => new Promise((done) => setTimeout(done, 40)));
            end();
            await act(() => new Promise((done) => setTimeout(done, 40)));
        };

        await drag(20, () => fireEvent.keyDown(document, { key: "Escape" }));
        expect(patterns()).toEqual(["builds_*", "builds_env", "jira_create"]);

        await drag(20, () =>
            fireEvent.pointerUp(
                screen.getByRole("button", { name: /^Rule 3 of 3: drag it/ }),
                { pointerId: 1, clientX: 10, clientY: 20 }
            )
        );
        expect(patterns()).toEqual(["jira_create", "builds_*", "builds_env"]);

        vi.restoreAllMocks();
    });

    it("says how many connected tools each rule matches, with their names behind the count", async () => {
        const user = userEvent.setup();

        render(
            <Editor
                start={three}
                review={coverage([
                    {
                        matches: ["builds_echo", "builds_env"],
                        first: ["builds_echo", "builds_env"],
                        counted: true,
                    },
                    {
                        matches: ["builds_env"],
                        first: [],
                        counted: true,
                        shadowedBy: 1,
                    },
                    { matches: [], first: [], counted: true },
                ])}
            />
        );

        const [first] = screen.getAllByText("matches 2 tools");

        if (first === undefined) throw new Error("no count");

        await user.hover(first);
        expect(
            (await screen.findAllByText("builds_echo, builds_env")).length
        ).toBeGreaterThan(0);
    });

    it("warns in place of a rule that never applies, naming the rule that matches first, and of one that matches nothing", () => {
        render(
            <Editor
                start={three}
                review={coverage([
                    {
                        matches: ["builds_echo", "builds_env"],
                        first: ["builds_echo", "builds_env"],
                        counted: true,
                    },
                    {
                        matches: ["builds_env"],
                        first: [],
                        counted: true,
                        shadowedBy: 1,
                    },
                    { matches: [], first: [], counted: true },
                ])}
            />
        );

        const [one, two, three_] = screen.getAllByRole("listitem");

        expect(one?.textContent).not.toMatch(
            /Never applies|Matches no connected/
        );
        expect(two?.textContent).toContain(
            "Never applies: rule 1 always matches first. Move this rule above it, or remove it."
        );
        expect(three_?.textContent).toContain("Matches no connected tool.");
        expect(screen.getByText("1 rule never applies")).toBeTruthy();
    });

    it("does not warn of a rule for messages outside or lessons, and says when an earlier rule is tried first", () => {
        render(
            <Editor
                start={three}
                review={coverage([
                    { matches: [], first: [], counted: false },
                    { matches: ["builds_env"], first: [], counted: true },
                    {
                        matches: ["builds_echo"],
                        first: ["builds_echo"],
                        counted: true,
                    },
                ])}
            />
        );

        const [one, two] = screen.getAllByRole("listitem");

        expect(one?.textContent).toContain("not a tool");
        expect(one?.textContent).not.toContain("Matches no connected tool");
        expect(two?.textContent).toContain(
            "An earlier rule is tried first for every connected tool this matches."
        );
    });

    it("says nothing of a rule's coverage while the review is not of the draft on the page", () => {
        render(
            <ToolsPart
                policy={three}
                review={coverage([
                    { matches: [], first: [], counted: true, shadowedBy: 1 },
                ])}
                fresh={false}
                change={() => undefined}
            />
        );

        expect(screen.getAllByText("checking…").length).toBeGreaterThan(0);
        expect(screen.queryByText(/Never applies/)).toBeNull();
    });

    it("lists the connected tools that no rule covers, and adds a rule for one with one press", async () => {
        const change = vi.fn();
        const user = userEvent.setup();

        render(
            <Editor start={three} review={coverage([])} onChange={change} />
        );

        const list = screen.getByRole("list", {
            name: "Connected tools no rule covers",
        });

        expect(list.textContent).toContain("mail_send");
        expect(screen.getByText("1 cannot be called")).toBeTruthy();

        await user.click(
            screen.getByRole("button", { name: "Add a rule for mail_send" })
        );

        expect(change).toHaveBeenLastCalledWith({
            ...three,
            tools: [...three.tools, { tool: "mail_send", tier: "confirm" }],
        });
    });

    it("says that every connected tool has a rule when none is left out", () => {
        render(
            <Editor
                start={three}
                review={policyReview({
                    tools: { rules: [], uncovered: [], known: ["builds_env"] },
                })}
            />
        );

        expect(
            screen.getByText(/^Every connected tool has a rule/)
        ).toBeTruthy();
    });

    it("marks the rule that the address names", () => {
        location.hash = "#policy/tools?rule=2";

        render(<Editor start={three} />);

        const rows = screen.getAllByRole("listitem");

        expect(rows[1]?.hasAttribute("data-selected")).toBe(true);
        expect(rows[0]?.hasAttribute("data-selected")).toBe(false);
    });
});
