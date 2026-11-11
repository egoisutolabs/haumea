// @vitest-environment jsdom
// Tests of the tool rules in the Policy editor: what a person types becomes the rule they meant, or changes nothing.
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PolicyConfig } from "@/lib/api";
import { ToolsPart } from "@/views/policy/sections";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: {},
    tools: [
        { tool: "jenkins_build", tier: "auto", args: { job: "*-staging" } },
    ],
};

afterEach(cleanup);

describe("the tool rules of the Policy editor", () => {
    it("keeps a rule's argument patterns when the new text has a mistake, and says so", async () => {
        const change = vi.fn();
        const user = userEvent.setup();

        render(<ToolsPart policy={policy} change={change} />);

        const args = screen.getByLabelText("Argument patterns");

        await user.clear(args);
        await user.type(args, "branch:main");
        await user.tab();

        // A text with a mistake must not make the rule match any arguments.
        expect(change).not.toHaveBeenCalled();
        expect(args.getAttribute("aria-invalid")).toBe("true");
        expect(screen.getByText(/Not applied/).textContent).toContain(
            "job=*-staging"
        );
    });

    it("takes valid patterns, and an empty text as any arguments", async () => {
        const change = vi.fn();
        const user = userEvent.setup();

        render(<ToolsPart policy={policy} change={change} />);

        const args = screen.getByLabelText("Argument patterns");

        await user.clear(args);
        await user.type(args, "job=api, branch=main");
        await user.tab();
        expect(change).toHaveBeenLastCalledWith({
            ...policy,
            tools: [
                {
                    tool: "jenkins_build",
                    tier: "auto",
                    args: { job: "api", branch: "main" },
                },
            ],
        });

        await user.clear(args);
        await user.tab();
        expect(change).toHaveBeenLastCalledWith({
            ...policy,
            tools: [{ tool: "jenkins_build", tier: "auto" }],
        });
    });

    it("says that haumea can call no tool when there is no rule, and adds a rule that asks a person", async () => {
        const change = vi.fn();
        const user = userEvent.setup();

        render(<ToolsPart policy={{ ...policy, tools: [] }} change={change} />);

        expect(screen.getByText(/haumea can call no tool/)).toBeTruthy();

        await user.click(screen.getByRole("button", { name: /Add tool rule/ }));
        expect(change).toHaveBeenLastCalledWith({
            ...policy,
            tools: [{ tool: "", tier: "confirm" }],
        });
    });
});
