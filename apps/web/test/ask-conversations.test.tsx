// @vitest-environment jsdom
// Owns checks that what a person typed and sent belongs to one conversation: a message that is being sent never
// shows in another conversation, each conversation keeps its own draft, and Ask moves nothing by itself.
import "./popup-environment";
import "./support/editor-environment";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Conversation } from "@/lib/api";
import { Ask } from "@/views/ask";
import { clearClients, mountAt, stubApi } from "./support/dashboard";

afterEach(() => {
    cleanup();
    clearClients();
    vi.unstubAllGlobals();
    sessionStorage.clear();
    location.hash = "";
});

/** The messages of the conversation: its name stands in the header too. */
/** What stands in the message field: the field is an editor of ui-sdk, which holds its words as text. */
const typed = (field: Element): string =>
    (field.textContent ?? "").replace(/\u200b/g, "");

const log = () => within(screen.getByRole("log", { name: "Messages" }));

const conversation = (id: string, text: string): Conversation => ({
    id,
    messages: [{ id: `${id}-m1`, role: "person", at: 1000, text }],
    tickets: [],
    evaluating: false,
});

const open = (hash: string) => {
    const asked = stubApi(
        { "/api/ask": { enabled: true }, "/api/ask/conversations": [] },
        {
            "/api/ask/conversation?id=c1": () =>
                Response.json(conversation("c1", "The first conversation")),
            // The read of the second conversation does not hold the new message yet.
            "/api/ask/conversation?id=c2": () =>
                Response.json(conversation("c2", "The second conversation")),
            "/api/ask/send?id=c2": () =>
                Response.json({ done: true, id: "console:new" }),
        }
    );

    mountAt(hash, (route) => <Ask id={route.path[0]} />);

    return asked;
};

it("shows a message that is being sent in its own conversation only", async () => {
    const user = userEvent.setup();

    open("#ask/c2");

    await log().findByText("The second conversation");
    await user.type(
        screen.getByRole("textbox", { name: "Message to haumea" }),
        "call builds_echo {{}{Enter}"
    );

    // Until the conversation's read holds the message, it shows as being sent, here.
    expect(await log().findByText("call builds_echo {}")).toBeTruthy();
    expect(screen.getByText("Sending")).toBeTruthy();

    location.hash = "#ask/c1";

    expect(await log().findByText("The first conversation")).toBeTruthy();
    await waitFor(() =>
        expect(log().queryByText("call builds_echo {}")).toBeNull()
    );
    expect(screen.queryByText("Sending")).toBeNull();

    // Back in its own conversation it is still there.
    location.hash = "#ask/c2";
    expect(await log().findByText("call builds_echo {}")).toBeTruthy();
});

it("keeps the draft of each conversation apart", async () => {
    const user = userEvent.setup();

    open("#ask/c1");

    await log().findByText("The first conversation");

    const field = () =>
        screen.getByRole<HTMLElement>("textbox", {
            name: "Message to haumea",
        });

    await user.type(field(), "half a thought");

    location.hash = "#ask/c2";
    await log().findByText("The second conversation");
    expect(typed(field())).toBe("");

    location.hash = "#ask/c1";
    await log().findByText("The first conversation");
    expect(typed(field())).toBe("half a thought");
});

it("shows a person's command as it was typed, and has no decoration that moves by itself", async () => {
    stubApi(
        { "/api/ask": { enabled: true }, "/api/ask/conversations": [] },
        {
            "/api/ask/conversation?id=c1": () =>
                Response.json(conversation("c1", "call on_call_lookup {}")),
        }
    );
    mountAt("#ask/c1", (route) => <Ask id={route.path[0]} />);

    // The underscores of the command are text: nothing reads them as emphasis.
    expect(await log().findByText("call on_call_lookup {}")).toBeTruthy();

    cleanup();
    mountAt("#ask", (route) => <Ask id={route.path[0]} />);

    await screen.findByRole("heading", { name: "Ask haumea" });
    await screen.findAllByText(/^No conversation yet\./);

    // Nothing on the empty page animates without end: a person who asked for less motion sees a still page.
    for (const element of document.querySelectorAll("*"))
        expect(element.className.toString()).not.toMatch(
            /animate-(spin|pulse-ring|shimmer)/
        );
});
