// @vitest-environment jsdom
// Owns checks of Recovery: what each stuck item is for, what it tried, when it tries next, its error, and the
// retry of one item beside the retry of all paused ones.
import "./popup-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "@/components/ui/toast";
import { type RecoveryState } from "@/lib/api/recovery";
import { Recovery } from "@/views/overview/recovery";
import { clearClients, mount, stubApi, visibleText } from "./support/dashboard";

afterEach(() => {
    toast.dismiss();
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
});

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

const stuck = (): RecoveryState => ({
    now: NOW,
    queued: [
        {
            kind: "reply",
            key: "m-1",
            state: "parked",
            attempts: 5,
            error: "The destination answered HTTP 503",
            ticketId: "k-9",
            title: "Check why build 12 failed",
            text: "Build report: payments build 12 failed in the cart test",
            to: "ci",
            canRetry: true,
        },
        {
            kind: "launch",
            key: "a-2",
            state: "pending",
            attempts: 1,
            due: NOW + 42_000,
            error: "no worker is free",
            ticketId: "k-10",
            title: "Restart checkout",
            canRetry: true,
        },
        {
            kind: "poll",
            key: "w-1:5",
            state: "waiting",
            attempts: 0,
            due: NOW - 10,
            error: "",
            canRetry: false,
        },
    ],
    messages: [
        {
            message: {
                id: "m-1",
                channel: { source: "ci", address: "builds" },
                text: "Build report: payments build 12 failed in the cart test",
                purpose: "result",
                ticketId: "k-9",
            },
            state: "parked",
            attempts: 5,
            error: "The destination answered HTTP 503",
            title: "Check why build 12 failed",
            canRetry: true,
        },
    ],
});

const served = (state: RecoveryState, responders = {}) =>
    stubApi({}, { "/api/recovery": () => Response.json(state), ...responders });

it("says for each item what work it is for, what it tried, when it tries next, and its error as code", async () => {
    served(stuck());
    mount(<Recovery />);

    const rows = within(
        await screen.findByRole("list", { name: "Queued work" })
    ).getAllByRole("listitem");

    const paused = visibleText(rows[0]);

    expect(paused).toContain("paused");
    expect(paused).toContain("Send a message to ci");
    expect(paused).toContain(
        "Build report: payments build 12 failed in the cart test"
    );
    expect(paused).toContain(
        "5 failed tries. Paused: haumea does not try it again by itself."
    );
    // The work is a link to it, by its title.
    expect(
        within(rows[0] ?? document.body)
            .getByRole("link", { name: "Check why build 12 failed" })
            .getAttribute("href")
    ).toBe("#work/k-9");
    expect(
        within(rows[0] ?? document.body).getByText(
            "The destination answered HTTP 503"
        ).tagName
    ).toBe("CODE");

    // An item that failed and is not paused says when its next try is, with the time of the clock.
    expect(visibleText(rows[1])).toMatch(
        /1 failed try\. Tries again in 42 s, at \d{1,2}:\d{2}/
    );
    expect(visibleText(rows[2])).toContain("Runs now.");
    // Work that waits for its first try runs alone: it has no Retry.
    expect(within(rows[2] ?? document.body).queryByRole("button")).toBeNull();
});

it("retries one item, and all paused items, each with its own button", async () => {
    const done = () => Response.json({ done: true });

    const asked = served(stuck(), {
        "/api/effect/retry?kind=launch&key=a-2": done,
        "/api/effects/unpark": done,
    });

    const user = userEvent.setup();

    mount(<Recovery />);

    await user.click(
        await screen.findByRole("button", { name: "Retry start an agent" })
    );
    await waitFor(() =>
        expect(asked.map((entry) => entry.path)).toContain(
            "/api/effect/retry?kind=launch&key=a-2"
        )
    );
    expect(await screen.findByText("It runs again now")).toBeTruthy();

    await user.click(
        screen.getByRole("button", { name: "Retry 1 paused item" })
    );
    await waitFor(() =>
        expect(asked.map((entry) => entry.path)).toContain(
            "/api/effects/unpark"
        )
    );
});

it("shows a message that did not go out the same way, with a retry of its own", async () => {
    const asked = served(stuck(), {
        "/api/effect/retry?kind=reply&key=m-1": () =>
            Response.json({
                done: false,
                why: "This item is no longer queued: it ran, or it was given up.",
            }),
    });

    const user = userEvent.setup();

    mount(<Recovery />);

    const row = within(
        await screen.findByRole("list", {
            name: "Messages that did not go out",
        })
    ).getByRole("listitem");

    const text = visibleText(row);

    expect(text).toContain("To ci");
    expect(text).toContain("5 tries. Paused: haumea does not try it again");
    expect(text).toContain("The destination answered HTTP 503");
    expect(
        within(row)
            .getByRole("link", { name: "Check why build 12 failed" })
            .getAttribute("href")
    ).toBe("#work/k-9");

    await user.click(
        within(row).getByRole("button", { name: "Retry the message to ci" })
    );
    await waitFor(() =>
        expect(asked.map((entry) => entry.path)).toContain(
            "/api/effect/retry?kind=reply&key=m-1"
        )
    );
    // haumea's own sentence says why it did not retry.
    expect(
        await screen.findByText(
            "This item is no longer queued: it ran, or it was given up."
        )
    ).toBeTruthy();
});

it("says what would show in each place when nothing is stuck", async () => {
    served({ now: NOW, queued: [], messages: [] });
    mount(<Recovery />);

    expect(
        await screen.findByText(
            /^Nothing waits\. Work that haumea still owes, .* A paused item gets a Retry\.$/
        )
    ).toBeTruthy();
    expect(
        screen.getByText(/^Every message went out\. A message that a Source/)
    ).toBeTruthy();
    expect(
        screen.getByRole("link", { name: "The Sources" }).getAttribute("href")
    ).toBe("#settings/sources");
});

it("shows the plain lists of a haumea that has no Recovery read, without a retry of one item", async () => {
    stubApi({
        "/api/effects": [
            {
                kind: "reply",
                key: "m-1",
                attempts: 5,
                due: Number.MAX_SAFE_INTEGER,
                error: "HTTP 503",
            },
        ],
        "/api/messages": [],
    });
    mount(<Recovery />);

    const queued = await screen.findByRole("list", { name: "Queued work" });

    expect(visibleText(queued)).toContain("paused");
    expect(visibleText(queued)).toContain("HTTP 503");
    expect(within(queued).queryByRole("button")).toBeNull();
    expect(
        screen.getByRole("button", { name: "Retry 1 paused item" })
    ).toBeTruthy();
});
