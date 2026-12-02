// Check that the helper searches logs through the real Policy and Journal, and cannot reach another tool.
import { runTicket, type TicketTurn, run } from "@haumea/core/testing";
import { afterEach, expect, it, vi } from "vitest";

const plugin = new URL("./log-searcher-agent.mjs", import.meta.url);

const delegate: TicketTurn = {
    calls: [
        {
            id: "delegate",
            tool: "haumea_delegate",
            args: { agent: "log-searcher", brief: "Why does checkout fail?" },
        },
    ],
};

const search: TicketTurn = {
    calls: [
        {
            id: "search",
            tool: "logs_search",
            args: { service: "checkout", query: "timeout" },
        },
    ],
};

const restart: TicketTurn = {
    calls: [
        {
            id: "restart",
            tool: "service_restart",
            args: { service: "checkout" },
        },
    ],
};

afterEach(() => vi.unstubAllGlobals());

it("lets the helper search logs and keeps the restart tool away from it, whatever the Policy allows", async () => {
    const fetcher = vi.fn<typeof fetch>(
        async () => new Response("12:01 timeout calling payments")
    );

    vi.stubGlobal("fetch", fetcher);

    const result = await run(
        runTicket({
            plugin,
            // The Policy allows both tools. The helper's own list is what narrows it.
            policy: {
                tools: [
                    { tool: "logs_*", tier: "read" },
                    { tool: "service_restart", tier: "auto" },
                ],
            },
            turns: [
                delegate,
                restart,
                search,
                { text: "payments times out since 12:01" },
                {
                    report: {
                        state: "ready",
                        text: "checkout fails because payments times out [1].",
                        evidence: [
                            {
                                call_id: "k-test-request/delegate:1",
                                claim: "payments times out",
                                quote: "timeout calling payments",
                            },
                        ],
                    },
                },
            ],
        })
    );

    expect(result.calls.map((entry) => entry.tool)).toEqual(["logs_search"]);
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
        "https://logs.example/search?service=checkout&q=timeout"
    );
    expect(result.journal.intents).toMatchObject([
        {
            id: "k-test-request/delegate:1",
            tool: "logs_search",
            replay: "safe",
        },
    ]);
    expect(result.report?.state).toBe("ready");
});

it("cannot search when the Policy has no rule for the log tool", async () => {
    const fetcher = vi.fn<typeof fetch>();

    vi.stubGlobal("fetch", fetcher);

    const result = await run(
        runTicket({
            plugin,
            policy: { tools: [] },
            turns: [
                delegate,
                search,
                { text: "The search was refused." },
                {
                    report: {
                        state: "blocked",
                        text: "No rule allows a search.",
                    },
                },
            ],
        })
    );

    expect(result.calls).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(JSON.stringify(result.journal.transcript)).toContain(
        "logs_search: error"
    );
});

it.each(["approve", "deny"] as const)(
    "requires an Approval before the helper's write: %s",
    async (answer) => {
        const requests: string[] = [];

        const result = await run(
            runTicket({
                plugin,
                policy: { tools: [{ tool: "logs_pin", tier: "confirm" }] },
                answerApproval: (request) => {
                    requests.push(JSON.stringify(request));

                    return answer;
                },
                turns: [
                    delegate,
                    {
                        calls: [
                            {
                                id: "pin",
                                tool: "logs_pin",
                                args: {
                                    line: "12:01 timeout calling payments",
                                },
                            },
                        ],
                    },
                    { text: "The pin request ended." },
                    { report: { state: "blocked", text: "The check ended." } },
                ],
            })
        );

        expect(requests).toHaveLength(1);
        expect(requests[0]).toContain("logs_pin");
        expect(result.approvals).toHaveLength(1);
        expect(result.calls).toHaveLength(answer === "approve" ? 1 : 0);
        expect(result.journal.intents).toMatchObject(
            answer === "approve"
                ? [
                      {
                          id: "k-test-request/delegate:1",
                          tool: "logs_pin",
                          replay: "unsafe",
                      },
                  ]
                : []
        );
    }
);
