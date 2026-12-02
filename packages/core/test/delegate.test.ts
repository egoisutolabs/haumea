// Tests of `haumea_delegate`: a helper reads for the agent with a history of its own; its calls take the normal path
// (Policy, Journal) and are evidence for the agent; it has no host tool; its limits hold.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Queue, Ref, type Schema } from "effect";
import { AiError, type Prompt, type Response } from "effect/ai";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { agentHarness } from "./support/agent.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [
        { tool: "jenkins_get_build", tier: "read" },
        { tool: "jenkins_delete_job", tier: "deny" },
    ],
};

const tools = [
    {
        name: "jenkins_get_build",
        readOnly: true,
        answer: () => "build 41: FAILURE at commit 9f3c2ab, long log follows",
    },
    { name: "jenkins_delete_job", readOnly: false },
];

const ticket: Ticket = {
    id: "k-1",
    title: "Checkout build fails",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true },
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "Find the commit that broke the build",
    },
    originTriggerId: "t1",
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "c1" }],
    reports: [],
};

const input = { id: "t1", text: "why is it red?", from: "alice", human: true };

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

const says = (text: string): ReadonlyArray<Response.PartEncoded> => [
    { type: "text", text },
];

const ready = (id: string, callId: string) =>
    call(id, "haumea_report", {
        state: "ready",
        text: "Commit 9f3c2ab broke the build [1].",
        evidence: [
            {
                call_id: callId,
                claim: "Build 41 failed at that commit.",
                quote: "FAILURE at commit 9f3c2ab",
            },
        ],
    });

const text = (
    value: Prompt.Prompt | ReadonlyArray<Prompt.Message> | undefined
): string => JSON.stringify(value);

describe("haumea_delegate", () => {
    it.live(
        "a helper starts from the brief alone, its call is checked and recorded, and the agent cites it as evidence",
        () =>
            Effect.gen(function* () {
                const { executor, journal, reports, runs, prompts } =
                    yield* agentHarness(
                        [
                            [
                                call("d1", "haumea_delegate", {
                                    brief: "Read build 41 of checkout and say which commit failed.",
                                }),
                            ],
                            // The helper: one read, one refused write, then its findings.
                            [
                                call("h1", "jenkins_get_build", { n: 41 }),
                                call("h2", "jenkins_delete_job", { job: "x" }),
                            ],
                            says(
                                "Commit 9f3c2ab, call k-1/d1:1: FAILURE at commit 9f3c2ab"
                            ),
                            [ready("r1", "k-1/d1:1")],
                        ],
                        { policy, tools }
                    );

                yield* executor.start(ticket, [input]);

                const report = yield* Queue.take(reports);

                expect(report.report.state).toBe("ready");
                expect((yield* Ref.get(runs)).map(([name]) => name)).toEqual([
                    "jenkins_get_build",
                ]);
                expect(yield* journal.intent("k-1", "k-1/d1:1")).toMatchObject({
                    ticketId: "k-1",
                    tool: "jenkins_get_build",
                });

                const seen = yield* Ref.get(prompts);

                // The helper knows the brief and the Ticket's scope, not the person's message or the agent's rules.
                expect(text(seen[1])).toContain("Read build 41 of checkout");
                expect(text(seen[1])).toContain("Find the commit that broke");
                expect(text(seen[1])).not.toContain("why is it red?");
                expect(text(seen[1])).not.toContain("haumea_report");

                // Its results carry the id to cite, and the refusal in the host's words.
                expect(text(seen[2])).toContain("[call k-1/d1:1]");
                expect(text(seen[2])).toContain(
                    "The Policy denies jenkins_delete_job"
                );

                // The agent gets the findings and the list of calls, not the build's log.
                expect(text(seen[3])).toContain("The helper's findings:");
                expect(text(seen[3])).toContain(
                    "[call k-1/d1:1] jenkins_get_build: ok"
                );
                expect(text(seen[3])).toContain(
                    "[call k-1/d1:2] jenkins_delete_job: error"
                );
                expect(text(seen[3])).not.toContain("long log follows");

                // The helper's messages are not the Ticket's transcript.
                expect(text(yield* journal.transcript("k-1"))).not.toContain(
                    "long log follows"
                );
            })
    );

    it.live(
        "a helper that fails at the model, runs out of turns, or gets no brief answers the agent, which goes on",
        () =>
            Effect.gen(function* () {
                const { executor, reports, prompts } = yield* agentHarness(
                    [
                        [call("d0", "haumea_delegate", {})],
                        [call("d1", "haumea_delegate", { brief: "Read it." })],
                        AiError.make({
                            module: "test",
                            method: "generateText",
                            reason: new AiError.AuthenticationError({
                                kind: "InvalidKey",
                            }),
                        }),
                        [call("d2", "haumea_delegate", { brief: "Read it." })],
                        [call("h1", "jenkins_get_build", { n: 1 })],
                        [call("h2", "jenkins_get_build", { n: 2 })],
                        [
                            call("r1", "haumea_report", {
                                state: "blocked",
                                text: "I could not read the builds.",
                            }),
                        ],
                    ],
                    {
                        policy,
                        tools,
                        delegate: {
                            maxTurns: 2,
                            timeoutSeconds: 30,
                            maxOutputChars: 2000,
                        },
                    }
                );

                yield* executor.start(ticket, [input]);

                expect((yield* Queue.take(reports)).report.state).toBe(
                    "blocked"
                );

                const seen = (yield* Ref.get(prompts)).map(text);

                expect(seen[1]).toContain("needs the helper's task");
                expect(seen[3]).toContain("The helper failed at the model");
                expect(seen.at(-1)).toContain("reached its limit of 2 turns");
                expect(seen.at(-1)).toContain("[call k-1/d2:2]");
            })
    );
});
