// Owns the dashboard reads and the mounted frame block that the frame feed checks share.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { vi } from "vitest";
import { PanelBlock } from "@/components/plugin-panel";
import type { FrameViewName } from "@/lib/api/frame-message";

const path = "/api/plugin-frame?plugin=0&panel=0&block=0&v=0123456789abcdef";

/** One open Ticket as `/api/tickets` answers it, with texts that must not reach a frame. */
export const row = {
    id: "t-1",
    title: "Repair checkout",
    open: true,
    waiting: { on: "person", action: "Approve the restart" },
    strength: "explicit",
    actor: "alice",
    threads: ["ops:room-1", "pager:p-9"],
    started: "2026-12-01T09:00:00.000Z",
    assignments: 1,
    latest: {
        state: "blocked",
        at: "2026-12-01T09:05:00.000Z",
        text: "SECRET REPORT TEXT",
    },
    uncertain: 0,
    repairs: 0,
    watches: 0,
};

/** What `/api/overview` answers, with texts that must not reach a frame. */
export const overview = {
    now: 1,
    policy: { mode: "enforce", version: "POLICY-VERSION" },
    health: { timers: { state: "ok", detail: "LOOP DETAIL", since: 1 } },
    needsPerson: [row],
    approvals: [
        { id: "a-1", ticketId: "t-1", tool: "restart", summary: "ARGUMENTS" },
    ],
    uncertain: [],
    stuckMessages: [],
    effects: {},
    counts: { open: 1, person: 1, worker: 0, event: 0, ended: 4 },
};

const clients: QueryClient[] = [];

/** Show one frame block and answer its window, with `postMessage` recorded. */
export const mount = (data?: FrameViewName[]) => {
    const client = new QueryClient();

    clients.push(client);
    render(
        <QueryClientProvider client={client}>
            <PanelBlock block={{ kind: "frame", path, height: 200, data }} />
        </QueryClientProvider>
    );

    const frame = document.querySelector("iframe");
    const inner = frame?.contentWindow;

    if (frame === null || inner === null || inner === undefined)
        throw new Error("The frame must be shown.");

    return { frame, inner, posted: vi.spyOn(inner, "postMessage") };
};

/** Answer the dashboard's two reads, and record each request. */
export const serve = () => {
    const fetcher = vi.fn(async (address: string, _init?: RequestInit) =>
        Response.json(address === "/api/overview" ? overview : [row])
    );

    vi.stubGlobal("fetch", fetcher);

    return fetcher;
};

/** Take the page down and undo every stub. */
export const reset = () => {
    cleanup();

    for (const client of clients.splice(0)) client.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
};
