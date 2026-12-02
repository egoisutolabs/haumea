// @vitest-environment jsdom
// Owns checks of the one-way feed to a plugin's frame: what is posted, and when.
import { act, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { mount, reset, serve } from "./frame-feed-fixture";

afterEach(reset);

/** The page's theme in a test page: light, and no stylesheet gives the tokens a value. */
const THEME = {
    scheme: "light",
    canvas: "",
    surface: "",
    sunken: "",
    ink: "",
    ink2: "",
    ink3: "",
    line: "",
    signal: "",
    fault: "",
    fontSans: "",
    fontMono: "",
};

it("posts the views a frame named, cut to the documented fields, after the frame loads and at each refresh", async () => {
    vi.useFakeTimers();
    const fetcher = serve();
    const { frame, posted } = mount(["overview", "tickets", "health"]);
    await act(() => vi.advanceTimersByTimeAsync(1));
    // The reads answered, but the document is not there yet: nothing is posted.
    expect(posted).not.toHaveBeenCalled();
    fireEvent.load(frame);

    const message = {
        type: "haumea:data",
        version: 1,
        theme: THEME,
        data: {
            overview: { open: 1, person: 1, worker: 0, event: 0, ended: 4 },
            tickets: [
                {
                    id: "t-1",
                    title: "Repair checkout",
                    state: "person",
                    source: "ops",
                    updatedAt: "2026-12-01T09:05:00.000Z",
                },
            ],
            health: [{ name: "timers", state: "ok" }],
        },
    };

    // The frame's origin is opaque, so the only target that reaches it is "*".
    expect(posted.mock.calls).toEqual([[message, "*"]]);
    // No Report text, approval summary, Policy or loop detail crosses.
    expect(JSON.stringify(posted.mock.calls)).not.toMatch(
        /SECRET|ARGUMENTS|POLICY|DETAIL|alice|Approve/
    );
    await act(() => vi.advanceTimersByTimeAsync(3001));
    expect(posted.mock.calls).toEqual([
        [message, "*"],
        [message, "*"],
    ]);
    expect(fetcher.mock.calls.map(([address]) => address).sort()).toEqual([
        "/api/overview",
        "/api/overview",
        "/api/tickets?state=open",
        "/api/tickets?state=open",
    ]);
});

it("posts only the views the block named, and makes only the reads they need", async () => {
    const fetcher = serve();
    const { frame, posted } = mount(["health"]);
    fireEvent.load(frame);
    await vi.waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
    expect(posted.mock.calls[0]?.[0]).toEqual({
        type: "haumea:data",
        version: 1,
        theme: THEME,
        data: { health: [{ name: "timers", state: "ok" }] },
    });
    expect(fetcher.mock.calls).toEqual([["/api/overview"]]);
});

it("posts the page's theme alone to a frame without data, and makes no read for it", async () => {
    vi.useFakeTimers();
    const fetcher = serve();
    const { frame, posted } = mount();
    fireEvent.load(frame);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    // Nothing of haumea crosses: the theme is no state of it.
    expect(posted.mock.calls).toEqual([
        [{ type: "haumea:data", version: 1, theme: THEME, data: {} }, "*"],
    ]);
    expect(fetcher).not.toHaveBeenCalled();
});

it("posts the theme again when the person changes it, so the frame follows the page", async () => {
    serve();
    document.documentElement.style.setProperty("--ink", "oklch(0.95 0 0)");
    const { frame, posted } = mount();
    fireEvent.load(frame);
    await vi.waitFor(() => expect(posted).toHaveBeenCalledTimes(1));

    act(() => document.documentElement.classList.add("dark"));

    await vi.waitFor(() => expect(posted).toHaveBeenCalledTimes(2));
    expect(posted.mock.calls[1]?.[0]).toMatchObject({
        theme: { scheme: "dark", ink: "oklch(0.95 0 0)" },
    });
    document.documentElement.classList.remove("dark");
    document.documentElement.style.removeProperty("--ink");
});
