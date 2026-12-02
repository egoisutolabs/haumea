// @vitest-environment jsdom
// Owns checks of the words of the health board: the plain label of each part, what a failure means for the
// work, the one line of the Overview, and the short state of the sidebar.
import "./popup-environment";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import {
    HEALTH_PARTS,
    healthLine,
    partWords,
    shellStatus,
} from "@/lib/words/health";
import { HealthParts } from "@/views/overview/health";
import { DEAD_MODEL, NOW, healthyBoard } from "./support/dashboard";

afterEach(cleanup);

const dead = {
    ...healthyBoard(),
    "model: assessor": {
        state: "degraded" as const,
        detail: DEAD_MODEL,
        since: NOW - 120_000,
    },
};

it("gives each part that haumea reports a plain label and what its failure means", () => {
    expect(
        Object.fromEntries(
            Object.entries(HEALTH_PARTS).map(([name, words]) => [
                name,
                words.label,
            ])
        )
    ).toEqual({
        passes: "Self-repair and stall watch",
        "effect retries": "Retries of queued work",
        timers: "Timers",
        "timer handlers": "Timer handlers",
        effects: "Queued work",
        "outbound messages": "Messages to people and systems",
        retention: "Clean-up of old records",
        evals: "Judging of new messages",
        "model: worker": "Model for the work",
        "model: assessor": "Model that judges requests",
    });

    for (const words of Object.values(HEALTH_PARTS))
        expect(words.impact).toMatch(/\.$/);

    expect(partWords("evals").impact).toBe(
        "New messages are not judged until this works."
    );
});

it("names a tool server by its server, and shows an unknown part as it is", () => {
    expect(partWords("tools: builds").label).toBe("Tool server builds");
    expect(partWords("tools: builds").impact).toMatch(/cannot use the tools/);
    expect(partWords("something new")).toEqual({
        label: "something new",
        trouble: "something new does not work",
    });
});

it("shows a healthy board as one line, and each part by its label one click away", async () => {
    const user = userEvent.setup();

    render(<HealthParts health={healthyBoard()} now={NOW} />);

    const toggle = screen.getByRole("button", {
        name: "Health: All 10 parts work",
    });

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Judging of new messages")).toBeNull();

    await user.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    for (const label of [
        "Self-repair and stall watch",
        "Retries of queued work",
        "Timers",
        "Timer handlers",
        "Queued work",
        "Clean-up of old records",
        "Judging of new messages",
        "Model for the work",
        "Model that judges requests",
        "Tool server builds",
    ])
        expect(screen.getByText(label)).toBeTruthy();

    // The technical names are in the hints only, with the detail.
    expect(screen.queryByText("evals")).toBeNull();
    expect(screen.getByText("evals: running").getAttribute("role")).toBe(
        "tooltip"
    );
    expect(screen.getAllByText("works for 3 h")).toHaveLength(10);
});

it("always lists a part that does not work, with what it means for the team's work", () => {
    render(<HealthParts health={dead} now={NOW} />);

    expect(
        screen.getByRole("button", {
            name: "Health: 1 of 10 parts does not work",
        })
    ).toBeTruthy();

    const failing = screen.getByRole("list", {
        name: "Parts that do not work",
    });

    expect(failing.textContent).toContain("Model that judges requests");
    expect(failing.textContent).toContain("failing for 2 min");
    expect(failing.textContent).toContain(
        "New messages are not judged until this model answers."
    );
    // The parts that work stay behind the click.
    expect(screen.queryByText("Timers")).toBeNull();
    expect(
        screen.getByText(`model: assessor: ${DEAD_MODEL}`).getAttribute("role")
    ).toBe("tooltip");
});

it("says in one line what a person needs to know about the whole", () => {
    expect(healthLine(dead, NOW, 0)).toBe(
        "Needs attention: the model that judges requests does not answer."
    );
    expect(
        healthLine(
            {
                ...dead,
                timers: { state: "error", detail: "failed", since: NOW },
            },
            NOW,
            0
        )
    ).toBe("Needs attention: the timers do not run, and 1 more part.");
    expect(healthLine(healthyBoard(), NOW, 0)).toBe(
        "Healthy. Running for 3 h."
    );
    expect(healthLine(healthyBoard(), NOW, 2)).toBe(
        "Healthy. 2 agents work now. Running for 3 h."
    );
    // No part has reported: nothing is known to work, so the line does not say "Healthy".
    expect(healthLine({}, NOW, 0)).toBe("Starting. No part has reported yet.");
    expect(healthLine({}, NOW, 2)).not.toContain("Healthy");
});

it("gives the sidebar a state that fits its width, with the full sentence for the hint", () => {
    expect(shellStatus(dead, 0, false)).toEqual({
        tone: "error",
        text: "Needs attention",
        hint: "Model that judges requests: this part does not work. Open the Overview to see why.",
    });
    expect(shellStatus(healthyBoard(), 0, false).text).toBe("Healthy and idle");
    expect(shellStatus(healthyBoard(), 1, false).text).toBe("1 agent working");
    expect(shellStatus(healthyBoard(), 3, false).text).toBe("3 agents working");
    expect(shellStatus({}, 0, false)).toEqual({
        tone: "busy",
        text: "Starting",
        hint: "No part of haumea has reported yet. The Overview shows each part when it does.",
    });
    expect(shellStatus(undefined, 0, true)).toMatchObject({
        tone: "error",
        text: "Not reachable",
    });

    // The longest text fits the sidebar's line: the old one, 30 characters, was cut.
    for (const working of [0, 1, 12])
        expect(
            shellStatus(healthyBoard(), working, false).text.length
        ).toBeLessThanOrEqual(18);
});
