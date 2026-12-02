// @vitest-environment jsdom
// Owns the proof that the dashboard never listens to a plugin's frame.
import { act, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { mount, reset, serve } from "./frame-feed-fixture";

afterEach(reset);

it("never listens to a frame: a message from the frame's window changes nothing", async () => {
    const listened = vi.spyOn(window, "addEventListener");
    const fetcher = serve();
    const { frame, inner, posted } = mount(["overview", "tickets", "health"]);
    fireEvent.load(frame);
    await vi.waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
    // The page registered no `message` listener, on the window or as a property.
    expect(listened.mock.calls.map(([type]) => type)).not.toContain("message");
    expect(window.onmessage).toBeNull();

    const before = document.body.innerHTML;
    const reads = fetcher.mock.calls.length;

    for (const data of [
        { type: "haumea:data", version: 1, data: {} },
        { type: "haumea:action", action: "/api/ticket/stop?id=t-1" },
        "approve",
    ])
        window.dispatchEvent(
            new MessageEvent("message", { data, origin: "null", source: inner })
        );

    await act(() => Promise.resolve());
    expect(document.body.innerHTML).toBe(before);
    expect(fetcher.mock.calls.length).toBe(reads);
    expect(posted).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls.every(([, init]) => init === undefined)).toBe(
        true
    );
});
