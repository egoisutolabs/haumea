// Tests of one Ticket as its page reads it: each tool call with what came of it, when it ran, the tool
// permission that decides it and the Approval that covered it; why the work was allowed, with the Decisions of
// the Ticket apart from the others of its Thread; and a Ticket nobody has.
import { describe, expect, it } from "@effect/vitest";
import { Effect, type Schema } from "effect";
import { Prompt } from "effect/ai";
import { authorizationOf } from "../../src/admin/tickets/authorization.ts";
import { decidingRule } from "../../src/admin/tickets/calls.ts";
import type { CallIntent } from "../../src/agent/journal.ts";
import { errorOutput, textOutput } from "../../src/agent/tool.ts";
import type { Decision } from "../../src/core/models/decision.ts";
import { policy, ticket, ticketsServed } from "./support.ts";

const call = (id: string, name: string, params: Schema.Json = {}) =>
    Prompt.makeMessage("assistant", {
        content: [
            Prompt.makePart("tool-call", {
                id,
                name,
                params,
                providerExecuted: false,
            }),
        ],
    });

const result = (id: string, name: string, text: string, failed = false) =>
    Prompt.makeMessage("tool", {
        content: [
            Prompt.makePart("tool-result", {
                id,
                name,
                isFailure: failed,
                result: `[call ${id}]\n${text}`,
                providerExecuted: false,
            }),
        ],
    });

const intent = (id: string, tool: string, at = 0): CallIntent => ({
    id,
    ticketId: "k-1",
    tool,
    args: {},
    replay: "unsafe",
    at,
});

describe("the tool calls of a Ticket on its page", () => {
    it.effect(
        "gives each call its state, its times when the Journal has them, and the rule that decides it",
        () =>
            Effect.gen(function* () {
                const { call: get, store, journal } = yield* ticketsServed;

                yield* store.saveTicket(ticket("k-1"));

                for (const message of [
                    call("c1", "builds_echo", { text: "hi" }),
                    result("c1", "builds_echo", "hi"),
                    call("c2", "deploy", { target: "staging" }),
                    result("c2", "deploy", "exit 1", true),
                    call("c3", "unknown_tool"),
                    result("c3", "unknown_tool", "not allowed", true),
                    call("r1", "haumea_report", { state: "ready" }),
                    result("r1", "haumea_report", "Recorded."),
                ])
                    yield* journal.append("k-1", message);

                yield* journal.begin(intent("c1", "builds_echo", 1000));
                // The intent holds when the call started, the outcome when it ended.
                yield* journal.finish("c1", {
                    ...textOutput("hi"),
                    endedAt: 1240,
                });
                // A call that was cut, and an older record, has the start alone.
                yield* journal.begin(intent("c2", "deploy", 2000));
                yield* journal.finish("c2", errorOutput("exit 1"));

                const { status, body } = yield* get("/api/ticket?id=k-1");

                expect(status).toBe(200);
                expect(body.calls).toEqual([
                    {
                        id: "c1",
                        tool: "builds_echo",
                        input: '{"text":"hi"}',
                        output: "hi",
                        state: "done",
                        startedAt: 1000,
                        endedAt: 1240,
                        rule: {
                            number: 1,
                            pattern: "builds_echo",
                            tier: "read",
                        },
                    },
                    {
                        id: "c2",
                        tool: "deploy",
                        input: '{"target":"staging"}',
                        output: "exit 1",
                        state: "failed",
                        startedAt: 2000,
                        rule: {
                            number: 3,
                            pattern: "deploy",
                            tier: "auto",
                            when: { target: "staging" },
                        },
                    },
                    {
                        id: "c3",
                        tool: "unknown_tool",
                        input: "{}",
                        output: "not allowed",
                        state: "refused",
                        said: "No tool permission of the Policy names unknown_tool, so haumea may not call it. Add one to let it run.",
                        policy: true,
                    },
                ]);
            })
    );

    it.effect(
        "names the Approval that covered a call with who answered it and when, and a call whose outcome is unknown",
        () =>
            Effect.gen(function* () {
                const { call: get, store, journal, log } = yield* ticketsServed;

                yield* store.saveTicket(
                    ticket("k-1", {
                        uncertain: [
                            {
                                callId: "c2",
                                tool: "deploy",
                                at: "2026-12-01T10:02:00.000Z",
                            },
                        ],
                    })
                );
                yield* store.saveTrigger({
                    id: "console:answer-1",
                    source: "console",
                    threads: ["console:conv-1"],
                    actor: {
                        source: "console",
                        id: "operator",
                        human: true,
                        name: "Ada",
                    },
                    scope: { row: "direct", observed: false },
                    text: "approve k-1:c1",
                    channels: [],
                    approval: { approvalId: "k-1:c1", verdict: "approve" },
                    at: "2026-12-01T10:01:00.000Z",
                });
                yield* store.saveThread({
                    key: "console:conv-1",
                    triggerIds: ["console:answer-1"],
                    members: { "k-1": "participant" },
                    ended: [],
                });
                yield* log.put({
                    id: "k-1:c1",
                    ticketId: "k-1",
                    tool: "builds_env",
                    summary: "name=HOME",
                    channels: [{ source: "console", address: "conv-1" }],
                });
                yield* log.settle("k-1:c1", "approve");

                for (const message of [
                    call("c1", "builds_env", { name: "HOME" }),
                    result("c1", "builds_env", "/home/ada"),
                    call("c2", "deploy", { target: "staging" }),
                    result("c2", "deploy", "interrupted", true),
                ])
                    yield* journal.append("k-1", message);

                yield* journal.begin(intent("c1", "builds_env"));
                yield* journal.begin(intent("c2", "deploy"));

                const { body } = yield* get("/api/ticket?id=k-1");
                const [approved, cut] = body.calls;

                expect(approved).toMatchObject({
                    id: "c1",
                    state: "done",
                    rule: { number: 2, tier: "confirm" },
                    approval: { id: "k-1:c1", state: "approve", by: "Ada" },
                });
                expect(approved.approval.settledAt).toBeTypeOf("number");
                // A call that was cut while it ran did not "fail": nobody knows what it did.
                expect(cut).toMatchObject({
                    id: "c2",
                    state: "unknown",
                    checked: false,
                });
            })
    );

    it("reads the rule that decides a call from the Policy, by the call's arguments", () => {
        expect(decidingRule(policy, "deploy", { target: "production" })).toBe(
            undefined
        );
        expect(decidingRule(policy, "builds_drop", {})).toEqual({
            number: 4,
            pattern: "builds_drop",
            tier: "deny",
        });
    });

    it.effect("answers 404 with a sentence for a Ticket nobody has", () =>
        Effect.gen(function* () {
            const { call: get } = yield* ticketsServed;

            expect(yield* get("/api/ticket?id=k-none")).toEqual({
                status: 404,
                body: { error: "No Ticket k-none." },
            });
        })
    );
});

describe("why a Ticket was allowed", () => {
    const decision = (
        id: string,
        change: Partial<Decision & { said: string }> = {}
    ): Decision & { said: string } => ({
        id,
        threadKey: "console:conv-1",
        triggerId: `console:${id}`,
        kind: "accept",
        reason: "The person asks for a deploy.",
        policyVersion: "p1",
        at: "2026-12-01T10:00:00.000Z",
        said: change.reason ?? "The person asks for a deploy.",
        ...change,
    });

    it("says in words what a person's request rests on, and keeps the model's assessment apart", () => {
        const answer = authorizationOf(
            ticket("k-1"),
            [
                decision("d-1", { ticketId: "k-1" }),
                decision("d-2", {
                    kind: "ignore",
                    reason: "not_addressed",
                    said: "The message was not addressed to haumea.",
                }),
                decision("d-3", { ticketId: "k-other" }),
            ],
            "p2"
        );

        expect(answer.said).toBe(
            "Ada asked for this work: Ada addressed haumea on console, and the Policy lets them ask. A person's request needs no work rule."
        );
        expect(answer.assessment).toBe("The person asks for a deploy.");
        // The Policy changed since the work was accepted.
        expect(answer).toMatchObject({ policyVersion: "p1", current: false });
        // A Decision about another message of the conversation is related: it is not this Ticket's own.
        expect(answer.own.map((entry) => entry.id)).toEqual(["d-1"]);
        expect(answer.related.map((entry) => entry.id)).toEqual(["d-2", "d-3"]);
    });

    it("says which work rule started work that nobody asked for", () => {
        const base = ticket("k-ci");

        const answer = authorizationOf(
            {
                ...base,
                mandate: {
                    ...base.mandate,
                    strength: "inferred",
                    actor: { source: "ci", id: "jenkins", human: false },
                    basis: { via: "bot", source: "ci", row: "events" },
                    rules: ["failed-builds"],
                },
            },
            [],
            "p1"
        );

        expect(answer.said).toBe(
            "haumea started this work by itself from a message of jenkins: jenkins is on the bots list of ci, and the work rule failed-builds matched. Nobody asked for it in words."
        );
        expect(answer.current).toBe(true);
        expect(answer.assessment).toBeUndefined();
    });
});
