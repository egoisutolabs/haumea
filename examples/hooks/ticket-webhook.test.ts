// Check which notices are posted, the bounded retry, and that a failure stays inside the best-effort feed.
import { loadPlugin, notifyActivity, run } from "@haumea/core/testing";
import { afterEach, expect, it, vi } from "vitest";

const url = "https://hooks.test/tickets";

const load = () =>
    run(
        loadPlugin(new URL("./ticket-webhook.mjs", import.meta.url), {
            settings: { "ticket-webhook": { url } },
        })
    );

const entry = (kind: "opened" | "ended" | "report", id = `t-1:${kind}`) => ({
    id,
    at: 5,
    kind,
    state: kind === "ended" ? "done" : "explicit",
    title: "Repair checkout",
    text: "REPORT TEXT",
    ticketId: "t-1",
});

/** Answer each request with the next status; a status of 0 is a network failure. */
const answering = (...statuses: number[]) => {
    const fetcher = vi.fn<typeof fetch>(async () => {
        const status = statuses.shift() ?? 200;

        if (status === 0) throw new TypeError("fetch failed");

        return new Response(null, { status });
    });

    vi.stubGlobal("fetch", fetcher);

    return fetcher;
};

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it("posts an opened and an ended Ticket once each, and no other notice", async () => {
    const fetcher = answering();
    const plugin = await load();

    await run(notifyActivity(plugin, entry("opened")));
    await run(notifyActivity(plugin, entry("report")));
    await run(notifyActivity(plugin, entry("ended")));

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenLastCalledWith(url, {
        method: "POST",
        signal: expect.any(AbortSignal),
        headers: {
            "content-type": "application/json",
            "idempotency-key": "t-1:ended",
        },
        body: JSON.stringify({
            id: "t-1:ended",
            kind: "ended",
            state: "done",
            ticketId: "t-1",
            title: "Repair checkout",
            at: 5,
        }),
    });
    // The text of a Report or of a message stays in haumea.
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain("REPORT TEXT");
});

it("tries a failing receiver three times and then gives up without failing the host", async () => {
    const plugin = await load();
    vi.useFakeTimers();
    const recovered = answering(503, 0, 200);
    const sent = run(notifyActivity(plugin, entry("opened")));

    await vi.runAllTimersAsync();
    await sent;
    expect(recovered).toHaveBeenCalledTimes(3);

    const down = answering(503, 503, 503, 200);
    const lost = run(notifyActivity(plugin, entry("ended")));

    await vi.runAllTimersAsync();
    // The hook threw. The host logs it and goes on: nothing is sent again later.
    await expect(lost).resolves.toBeUndefined();
    expect(down).toHaveBeenCalledTimes(3);
});

it("does not repeat a request the receiver refused", async () => {
    const fetcher = answering(401, 200);

    await run(notifyActivity(await load(), entry("opened")));
    expect(fetcher).toHaveBeenCalledTimes(1);
});
