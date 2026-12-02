// @vitest-environment jsdom
// Owns the checks that the dashboard shows the API's sentence for a refusal of the Policy, never the code, and
// that a message between its storing and its Decision shows as being judged.
import "./popup-environment";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Activity } from "@/views/work/activity";
import type { ActivityEntry, Overview } from "@/lib/api";
import { ticketsInNeed } from "@/lib/api/overview";
import { activityWord, decisionReason } from "@/lib/words/states";
import { emptyOverview, workingTicket } from "./support/dashboard";

afterEach(cleanup);

const SENTENCE =
    "This sender is a machine that is not on the bots list of ci. Add it: haumea policy bot ci jenkins";

const feed = (entries: ActivityEntry[], hash = "#work/activity?show=all") => {
    // Every message, whatever was decided: the feed itself opens on what started nothing.
    location.hash = hash;

    const client = new QueryClient({
        defaultOptions: { queries: { staleTime: Infinity } },
    });

    client.setQueryData(["activity"], entries);

    return render(
        <QueryClientProvider client={client}>
            <Activity />
        </QueryClientProvider>
    );
};

it("shows the sentence of a refusal whole in the activity, and never its code", () => {
    feed([
        {
            id: "one",
            at: 1000,
            kind: "decision",
            state: "ignore",
            title: "build 12 failed",
            text: SENTENCE,
            code: "bot_not_listed",
        },
    ]);

    // The sentence is the content of its row: it shows whole, and the row is the Overview's row of a Decision.
    const line = screen.getByText(SENTENCE).closest("span.block")!;

    expect(line.className).toContain("break-words");
    expect(line.className).not.toMatch(/truncate|line-clamp/);
    expect(screen.queryByText(/bot_not_listed/)).toBeNull();
});

it("uses the API's sentence for a Decision in the work's page and in Ask, and the record of an older haumea", () => {
    expect(decisionReason({ reason: "bot_not_listed", said: SENTENCE })).toBe(
        SENTENCE
    );
    expect(decisionReason({ reason: "The build is green." })).toBe(
        "The build is green."
    );
});

it("lists each message with what was decided as a feed, a message that is not decided yet as being judged, and no Report", () => {
    feed([
        {
            id: "ci:2:judging",
            at: 3000,
            kind: "judging",
            state: "queued",
            title: "build 13 failed",
            text: "This message is stored and waits to be judged.",
            triggerId: "ci:2",
        },
        {
            id: "ci:1:judging",
            at: 2000,
            kind: "judging",
            state: "evaluating",
            title: "build 12 failed",
            text: "haumea judges this message now.",
            triggerId: "ci:1",
        },
        {
            id: "d",
            at: 1500,
            kind: "decision",
            state: "accept",
            title: "call builds_echo {}",
            text: "A person asked for it.",
            ticketId: "k-1",
        },
        {
            id: "r",
            at: 1000,
            kind: "report",
            state: "ready",
            title: "A Ticket",
            text: "Done.",
        },
    ]);

    const list = screen.getByRole("list", {
        name: "What reached haumea, and what it decided",
    });

    expect(screen.getByText("being judged")).toBeTruthy();
    expect(screen.getByText("waits to be judged")).toBeTruthy();
    expect(screen.getByText("accepted")).toBeTruthy();
    // The outcomes of work are on the Overview: this list is the intake.
    expect(within(list).queryByText("A Ticket")).toBeNull();
    // The newest message is first.
    expect(within(list).getAllByRole("listitem")[0]?.textContent).toContain(
        "build 13 failed"
    );
    // A message that became work links to it, and its raw command keeps its underscore.
    expect(
        screen.getByRole("link", { name: "Open the work" }).getAttribute("href")
    ).toBe("#work/k-1");
    expect(list.textContent).toContain("call builds_echo {}");
    expect(within(list).getByText("builds_echo").tagName).toBe("CODE");
    expect(activityWord("judging", "evaluating")).toBe("being judged");
});

it("reads the Tickets of needsPerson next to the parts that do not work, and the list of an older haumea", () => {
    const row = {
        ...workingTicket(),
        waiting: { on: "person" as const, action: "confirm the result" },
    };

    const overview: Overview = {
        ...emptyOverview(),
        needsPerson: [
            {
                kind: "part",
                name: "model: assessor",
                state: "degraded",
                detail: "The model endpoint did not answer.",
                since: 1,
            },
            { kind: "ticket", ...row },
            row,
        ],
    };

    expect(ticketsInNeed(overview).map((entry) => entry.id)).toEqual([
        "k-1",
        "k-1",
    ]);
});
