// @vitest-environment jsdom
// Owns checks of the Ask view's live preview: the text the agent writes now, and its swap to the real message.
import "./popup-environment";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Conversation } from "@/lib/api";
import { Ask } from "@/views/ask";

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

const ticket = {
    id: "k-1",
    title: "Check checkout",
    open: true,
    waiting: { on: "worker" as const, action: "the agent works" },
    strength: "explicit",
    actor: "operator",
    threads: ["console:c1"],
    assignments: 1,
    uncertain: 0,
    repairs: 0,
    watches: 0,
};

const asked = {
    id: "m1",
    role: "person" as const,
    at: 1000,
    text: "Is checkout ok?",
};

const conversation = (live?: string): Conversation => ({
    id: "c1",
    messages: [asked],
    tickets: [live === undefined ? ticket : { ...ticket, live }],
    evaluating: false,
});

it("shows what the agent writes as a preview, then the real message in its place", async () => {
    // The page reads only what the test puts in the cache: a request never answers.
    vi.stubGlobal("fetch", () => new Promise(() => undefined));

    const client = new QueryClient({
        defaultOptions: { queries: { staleTime: Infinity } },
    });

    const show = (next: Conversation) =>
        act(() => {
            client.setQueryData(["conversation", "c1"], next);
        });

    client.setQueryData(["ask"], { enabled: true, source: "console" });
    client.setQueryData(["conversations"], []);
    client.setQueryData(["conversation", "c1"], conversation());

    render(
        <QueryClientProvider client={client}>
            <Ask id="c1" />
        </QueryClientProvider>
    );

    // The agent works and its model wrote nothing yet.
    expect(screen.getByText("Thinking")).toBeTruthy();
    expect(screen.queryByText("writing…")).toBeNull();

    show(conversation("Checkout looks"));

    const preview = await screen.findByLabelText("haumea is writing");

    expect(preview.textContent).toBe("Checkout looks");
    expect(screen.getByText("writing…")).toBeTruthy();
    expect(screen.queryByText("Thinking")).toBeNull();

    show(conversation("Checkout looks fine"));
    await waitFor(() =>
        expect(screen.getByLabelText("haumea is writing").textContent).toBe(
            "Checkout looks fine"
        )
    );

    // The answer arrived: the Ticket waits for the person, and the message stands where the preview was.
    show({
        id: "c1",
        messages: [
            asked,
            {
                id: "r1",
                role: "haumea",
                at: 2000,
                text: "Checkout looks fine.",
                purpose: "result",
                ticketId: "k-1",
            },
        ],
        tickets: [
            { ...ticket, waiting: { on: "person", action: "read the result" } },
        ],
        evaluating: false,
    });

    expect(await screen.findByText("Checkout looks fine.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("writing…")).toBeNull());
    expect(screen.queryByLabelText("haumea is writing")).toBeNull();
});
