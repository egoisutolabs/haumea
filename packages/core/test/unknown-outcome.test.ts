// Tests of a tool call whose answer was lost, such as when the connection to its tool server broke during the call:
// a write stays on the Ticket as an unknown outcome for a person to check; a read does not.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Queue, type Schema } from "effect";
import type { Response } from "effect/ai";
import { errorOutput } from "../src/agent/tool.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { agentHarness } from "./support/agent.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [
        { tool: "jira_create_issue", tier: "auto" },
        { tool: "datadog_search_logs", tier: "read" },
    ],
};

const lost = () =>
    Effect.succeed({
        ...errorOutput("The connection broke during this call."),
        unknownOutcome: true,
    });

const tools = [
    { name: "jira_create_issue", readOnly: false, run: lost },
    { name: "datadog_search_logs", readOnly: true, run: lost },
];

const ticket: Ticket = {
    id: "k-1",
    title: "File an issue",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true },
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "File a Jira issue",
    },
    originTriggerId: "t1",
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "c1" }],
    reports: [],
};

const call = (
    id: string,
    name: string,
    params: Record<string, Schema.Json>
): Response.PartEncoded => ({
    type: "tool-call",
    id,
    name,
    params,
    providerExecuted: false,
});

describe("a tool call whose answer was lost", () => {
    it.live(
        "keeps a write on the Ticket as an unknown outcome, and not a read",
        () =>
            Effect.gen(function* () {
                const { executor, reports, requests } = yield* agentHarness(
                    [
                        [
                            call("c1", "datadog_search_logs", {}),
                            call("c2", "jira_create_issue", {}),
                        ],
                        [
                            call("c3", "haumea_report", {
                                state: "blocked",
                                text: "I could not confirm that the issue exists.",
                            }),
                        ],
                    ],
                    { policy, tools }
                );

                yield* executor.start(ticket, [
                    { id: "t1", text: "file it", from: "alice", human: true },
                ]);
                expect((yield* Queue.take(reports)).report.state).toBe(
                    "blocked"
                );

                // Only the write: the Ticket names it by its call, for a person to check in Jira.
                expect(yield* Queue.takeAll(requests)).toEqual([
                    { method: "recordUncertain", args: ["k-1", "c2"] },
                ]);
            })
    );
});
