// Tests of what the dashboard's API answers to a request it cannot read: status 400 with the field named, and
// 404 for a record nobody has. No route takes a bad body as an empty one, and no action says `done` for nothing.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { askRoutes } from "../../src/admin/ask.ts";
import { policyRoutes } from "../../src/admin/policy.ts";
import { HaumeaConfig } from "../../src/app/config.ts";
import { ApprovalLog, MemoryApprovalLog } from "../../src/core/approvals.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import { MemoryReceipts } from "../../src/core/outbox.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import { MemoryPolicyStore, PolicyStore } from "../../src/core/policy/store.ts";
import { Assessment } from "../../src/core/ports.ts";
import { Activities } from "../../src/executor/activity.ts";
import { collectingInbox } from "../../src/sources/inbox.ts";
import { type RunningSource, Sources } from "../../src/sources/registry.ts";
import { PORT, served } from "../support/admin-routes.ts";
import { engineHarness } from "../support/harness.ts";
import { ticket, ticketsServed } from "./support.ts";

const policy: PolicyConfig = {
    mode: "auto",
    rules: [],
    sources: {
        console: { allowed: [{ id: "operator" }], bots: [], admission: {} },
    },
    tools: [{ tool: "builds_echo", tier: "read" }],
};

const CONVERSATION =
    "The query needs id: the conversation, 1 to 64 letters, digits, _ or -.";

const ask = Effect.gen(function* () {
    const h = yield* engineHarness(policy, Assessment.Ignore({ reason: "no" }));
    const sent: Array<Trigger> = [];

    const services = yield* Layer.build(
        Layer.mergeAll(
            MemoryApprovalLog,
            MemoryReceipts,
            Activities.layer,
            collectingInbox(sent),
            Layer.succeed(Sources, {
                // SAFETY: the routes read the kind, the id and whether the Source is on.
                instances: [
                    {
                        id: "console",
                        kind: "console",
                        enabled: true,
                    } as RunningSource,
                ],
            }),
            Layer.succeedContext(h.context)
        )
    );

    return {
        call: yield* served(askRoutes(PORT), services),
        log: yield* Effect.provideContext(ApprovalLog, services),
        store: h.store,
        sent,
    };
});

const said = (
    id: string,
    text: string,
    change: Partial<Trigger> = {}
): Trigger => ({
    id: `console:${id}`,
    source: "console",
    threads: ["console:c1"],
    actor: { source: "console", id: "operator", human: true, name: "Operator" },
    scope: { row: "direct", observed: false },
    text,
    channels: [{ source: "console", address: "c1" }],
    at: "2026-12-01T10:00:00.000Z",
    ...change,
});

describe("a conversation of Ask", () => {
    it.effect(
        "holds what a person wrote, and not their press on Approve or Deny: the Approval says how it ended",
        () =>
            Effect.gen(function* () {
                const { call, store } = yield* ask;

                yield* store.saveTrigger(
                    said("m1", 'call builds_env {"name":"PATH"}')
                );
                yield* store.saveTrigger(
                    said("m2", "deny k-1:c1", {
                        approval: { approvalId: "k-1:c1", verdict: "deny" },
                    })
                );
                yield* store.saveThread({
                    key: "console:c1",
                    triggerIds: ["console:m1", "console:m2"],
                    members: {},
                    ended: [],
                });

                const { body } = yield* call("/api/ask/conversation?id=c1");

                expect(
                    body.messages.map(
                        (message: { text: string }) => message.text
                    )
                ).toEqual(['call builds_env {"name":"PATH"}']);
            })
    );
});

describe("a message of Ask that cannot be read", () => {
    it.effect("answers 400 and names the conversation id or the text", () =>
        Effect.gen(function* () {
            const { call, sent } = yield* ask;
            const body = JSON.stringify({ text: "hello" });

            expect(yield* call("/api/ask/send", "POST", body)).toEqual({
                status: 400,
                body: { error: CONVERSATION },
            });
            expect(
                yield* call("/api/ask/send?id=has%20a%20space", "POST", body)
            ).toEqual({ status: 400, body: { error: CONVERSATION } });

            const needsText = {
                status: 400,
                body: { error: 'The body needs "text": a string.' },
            };

            expect(yield* call("/api/ask/send?id=c1", "POST", "{}")).toEqual(
                needsText
            );
            expect(
                yield* call("/api/ask/send?id=c1", "POST", '{"text":7}')
            ).toEqual(needsText);
            expect(
                yield* call("/api/ask/send?id=c1", "POST", "{not json")
            ).toEqual(needsText);
            expect(yield* call("/api/ask/send?id=c1", "POST")).toEqual(
                needsText
            );
            // Nothing of these became a message.
            expect(sent).toEqual([]);

            expect(
                yield* call("/api/ask/send?id=c1", "POST", body)
            ).toMatchObject({
                status: 200,
                body: { done: true },
            });
            expect(sent).toHaveLength(1);
        })
    );

    it.effect(
        "answers 400 for an answer without an Approval id or a verdict, and 404 for an Approval nobody has",
        () =>
            Effect.gen(function* () {
                const { call, log, sent } = yield* ask;

                const needs = {
                    status: 400,
                    body: {
                        error: 'The body needs "approvalId": a string, and "verdict": "approve" or "deny". It may have "reason" and "name": strings.',
                    },
                };

                expect(
                    yield* call("/api/ask/approval?id=c1", "POST", "{}")
                ).toEqual(needs);
                expect(
                    yield* call(
                        "/api/ask/approval?id=c1",
                        "POST",
                        JSON.stringify({
                            approvalId: "k-1:c1",
                            verdict: "maybe",
                        })
                    )
                ).toEqual(needs);

                const answer = JSON.stringify({
                    approvalId: "k-1:c1",
                    verdict: "approve",
                });

                expect(
                    yield* call("/api/ask/approval", "POST", answer)
                ).toEqual({ status: 400, body: { error: CONVERSATION } });

                // Before: `{ "done": true }`, for an Approval that does not exist.
                expect(
                    yield* call("/api/ask/approval?id=c1", "POST", answer)
                ).toEqual({
                    status: 404,
                    body: {
                        error: "No Approval has the id k-1:c1. The open ones are in the Overview.",
                    },
                });
                expect(sent).toEqual([]);

                yield* log.put({
                    id: "k-1:c1",
                    ticketId: "k-1",
                    tool: "builds_env",
                    summary: "name=HOME",
                    channels: [{ source: "console", address: "c1" }],
                });

                expect(
                    yield* call("/api/ask/approval?id=c1", "POST", answer)
                ).toEqual({ status: 200, body: { done: true } });
                expect(sent.map((trigger) => trigger.approval)).toEqual([
                    { approvalId: "k-1:c1", verdict: "approve" },
                ]);

                // An Approval that ended is not answered a second time.
                yield* log.settle("k-1:c1", "deny");

                expect(
                    yield* call("/api/ask/approval?id=c1", "POST", answer)
                ).toEqual({
                    status: 200,
                    body: {
                        done: false,
                        why: "This Approval does not wait any more: it is denied.",
                    },
                });
            })
    );

    it.effect(
        "gives the agent the reason of a denial as a note, and records a name given at the dashboard as a claim",
        () =>
            Effect.gen(function* () {
                const { call, log, sent, store } = yield* ask;

                yield* store.saveTicket({
                    id: "k-2",
                    title: "Read PATH",
                    mandate: {
                        policyVersion: "p1",
                        strength: "explicit",
                        actor: {
                            source: "console",
                            id: "operator",
                            human: true,
                        },
                        basis: {
                            via: "addressed",
                            source: "console",
                            row: "direct",
                        },
                        rules: [],
                        scope: "Read PATH",
                    },
                    originTriggerId: "console:m1",
                    threads: ["console:c1"],
                    channels: [{ source: "console", address: "c1" }],
                    reports: [],
                    assignments: [
                        {
                            id: "a-1",
                            state: "running",
                            createdAt: "2026-12-01T10:00:00.000Z",
                        },
                    ],
                });
                yield* log.put({
                    id: "k-2:c1",
                    ticketId: "k-2",
                    tool: "builds_env",
                    summary: "name=PATH",
                    channels: [{ source: "console", address: "c1" }],
                });

                expect(
                    yield* call(
                        "/api/ask/approval?id=c1",
                        "POST",
                        JSON.stringify({
                            approvalId: "k-2:c1",
                            verdict: "deny",
                            reason: "  PATH holds a token on this host.  ",
                            name: "Dana",
                        })
                    )
                ).toEqual({ status: 200, body: { done: true } });

                // The verdict is the same Trigger as before; the name is marked as a claim, never as a fact.
                expect(sent.at(-1)).toMatchObject({
                    approval: { approvalId: "k-2:c1", verdict: "deny" },
                    actor: { id: "operator", name: "Dana" },
                    meta: { claimed: "name" },
                });

                // The reason reached the work as a note, which the agent reads with the call's result.
                expect(
                    ((yield* store.ticket("k-2"))?.inputs ?? []).map(
                        (input) => input.text
                    )
                ).toEqual([
                    "A person notes: A person denied builds_env (Dana, a name given at the dashboard) and gives this reason: PATH holds a token on this host.",
                ]);
            })
    );

    it.effect(
        "answers 400 for a conversation or its steps with an id that is none",
        () =>
            Effect.gen(function* () {
                const { call } = yield* ask;

                expect(yield* call("/api/ask/conversation?id=a/b")).toEqual({
                    status: 400,
                    body: { error: CONVERSATION },
                });
            })
    );
});

describe("an action on a Ticket that cannot be read", () => {
    it.effect(
        "answers 400 for a note without a text, and for a body that is no JSON",
        () =>
            Effect.gen(function* () {
                const { call, store } = yield* ticketsServed;

                yield* store.saveTicket(ticket("k-1"));

                const needsText = {
                    status: 400,
                    body: { error: 'The body needs "text": a string.' },
                };

                expect(
                    yield* call("/api/ticket/note?id=k-1", "POST", "{}")
                ).toEqual(needsText);
                expect(
                    yield* call(
                        "/api/ticket/note?id=k-1",
                        "POST",
                        '{"text":["a"]}'
                    )
                ).toEqual(needsText);
                expect(yield* call("/api/ticket/note?id=k-1", "POST")).toEqual(
                    needsText
                );
                // A text of spaces decodes, and is refused as an action: the request itself was read.
                expect(
                    yield* call(
                        "/api/ticket/note?id=k-1",
                        "POST",
                        '{"text":"  "}'
                    )
                ).toEqual({
                    status: 200,
                    body: { done: false, why: "A note needs a text." },
                });
            })
    );

    it.effect(
        "stops with no body at all, and answers 400 for a reason that is no string",
        () =>
            Effect.gen(function* () {
                const { call, store } = yield* ticketsServed;

                yield* store.saveTicket(ticket("k-1"));

                expect(
                    yield* call(
                        "/api/ticket/stop?id=k-1",
                        "POST",
                        '{"reason":5}'
                    )
                ).toEqual({
                    status: 400,
                    body: { error: 'The body may have "reason": a string.' },
                });
                expect(
                    yield* call("/api/ticket/stop?id=k-1", "POST", "{broken")
                ).toMatchObject({ status: 400 });
                expect((yield* store.ticket("k-1"))?.ended).toBeUndefined();

                expect(yield* call("/api/ticket/stop?id=k-1", "POST")).toEqual({
                    status: 200,
                    body: { done: true },
                });
            })
    );
});

/** The parts of the config that the Policy's routes read. */
const config: Pick<typeof HaumeaConfig.Service, "policy" | "sources"> = {
    policy,
    sources: { console: { kind: "console" } },
};

describe("a save of the Policy that cannot be read", () => {
    const saving = Effect.gen(function* () {
        const h = yield* engineHarness(
            policy,
            Assessment.Ignore({ reason: "no" })
        );

        const services = yield* Layer.build(
            Layer.mergeAll(
                MemoryPolicyStore,
                // SAFETY: the routes read the Sources, the schedules and the Policy of the config.
                Layer.succeed(
                    HaumeaConfig,
                    config as typeof HaumeaConfig.Service
                ),
                Layer.succeedContext(h.context)
            )
        );

        const policies = yield* Effect.provideContext(PolicyStore, services);

        yield* policies.seed(policy);

        return { call: yield* served(policyRoutes(PORT), services), policies };
    });

    it.effect("answers 400 and names `base` when the body lacks it", () =>
        Effect.gen(function* () {
            const { call } = yield* saving;

            expect(
                yield* call("/api/policy", "POST", JSON.stringify({ policy }))
            ).toEqual({
                status: 400,
                body: {
                    error: 'The body needs "policy": the Policy to save, and "base": the number of the revision that was changed.',
                },
            });
        })
    );

    it.effect(
        "answers 400 with each mistake of a Policy that does not fit as a plain line, and saves nothing",
        () =>
            Effect.gen(function* () {
                const { call, policies } = yield* saving;

                const answer = yield* call(
                    "/api/policy",
                    "POST",
                    JSON.stringify({
                        policy: {
                            ...policy,
                            mode: "sometimes",
                            tools: [{ tool: "builds_echo", teir: "read" }],
                        },
                        base: 1,
                    })
                );

                expect(answer.status).toBe(400);
                expect(answer.body.error).toMatch(
                    /^The Policy has 2 mistakes:/
                );
                expect(answer.body.error).toContain("`mode` must be");
                expect(answer.body.error).toContain(
                    "`tools[0].teir` is not a key of the Policy. Did you mean `tools[0].tier`"
                );
                expect((yield* policies.history).length).toBe(1);

                // A Policy that names a Source the config does not have does not fit this haumea.
                expect(
                    yield* call(
                        "/api/policy",
                        "POST",
                        JSON.stringify({
                            policy: {
                                ...policy,
                                sources: {
                                    ...policy.sources,
                                    teams: {
                                        allowed: [],
                                        bots: [],
                                        admission: {},
                                    },
                                },
                            },
                            base: 1,
                        })
                    )
                ).toEqual({
                    status: 400,
                    body: {
                        error: "The Policy names Sources that are not configured: teams",
                    },
                });
            })
    );

    it.effect("saves a Policy that fits, as before", () =>
        Effect.gen(function* () {
            const { call } = yield* saving;

            expect(
                yield* call(
                    "/api/policy",
                    "POST",
                    JSON.stringify({
                        policy: { ...policy, mode: "observe" },
                        base: 1,
                    })
                )
            ).toMatchObject({ status: 200, body: { done: true, revision: 2 } });
        })
    );
});
