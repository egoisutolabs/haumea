// Safety regressions of Approvals and the Policy: each test is a counterexample that a model of the rules once
// found in the code, and that the code no longer has.
import { outboxOf, sourceFacts } from "../support/ports.ts";
import { describe, expect, it } from "@effect/vitest";
import { engineHarness } from "../support/harness.ts";
import { Effect, Fiber, Layer, Ref } from "effect";
import { Approvals, MemoryApprovalLog } from "../../src/core/approvals.ts";
import type { Ticket } from "../../src/core/models/ticket.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import { type PolicyConfig } from "../../src/core/policy/config.ts";
import { gate } from "../../src/core/policy/gate.ts";
import { revalidate } from "../../src/core/policy/mandate.ts";
import { Assessment, PolicySource } from "../../src/core/ports.ts";
import { MemoryTimers } from "../../src/core/timers.ts";
import { authorize } from "../../src/executor/guard.ts";

const rule = {
    id: "triage",
    name: "Triage",
    enabled: true,
    instruction: "Triage requests.",
};

const policy: PolicyConfig = {
    mode: "auto",
    rules: [rule],
    sources: {
        teams: {
            allowed: [],
            bots: [],
            admission: { support: { unlistedAddressed: "inferred" } },
        },
        other: { allowed: [{ id: "reviewer" }], bots: [], admission: {} },
    },
    tools: [{ tool: "write", tier: "confirm" }],
};

const trigger = (id: string): Trigger => ({
    id,
    source: "teams",
    threads: ["teams:original"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "support", observed: true },
    text: "Triage this.",
    channels: [{ source: "teams", address: "original" }],
    at: "2026-11-06T00:00:00Z",
});

const ticket: Ticket = {
    id: "k-original",
    title: "Original ticket",
    originTriggerId: "original",
    mandate: {
        policyVersion: "test",
        strength: "explicit",
        actor: trigger("original").actor,
        basis: { via: "addressed", source: "teams", row: "support" },
        rules: [],
        scope: "Triage",
    },
    threads: ["teams:original"],
    channels: [{ source: "teams", address: "original" }],
    reports: [],
};

const harness = () =>
    Effect.gen(function* () {
        const starts = yield* Ref.make<ReadonlyArray<string>>([]);

        const {
            engine,
            store,
            approvals,
            policy: current,
        } = yield* engineHarness(
            policy,
            Assessment.Accept({
                title: "Triage",
                scope: "Triage",
                rules: ["triage"],
                acknowledgement: "",
                reason: "rule matched",
            }),
            {
                executor: {
                    start: (work) =>
                        Ref.update(starts, (all) => [...all, work.id]),
                },
            }
        );

        return { engine, store, approvals, current, starts };
    });

describe("safety regressions of Approvals and the Policy", () => {
    it.effect(
        "B1 fixed: an inferred mandate does not resume in off mode after its sender becomes listed",
        () =>
            Effect.gen(function* () {
                const { engine, store, current, starts } = yield* harness();
                const original = trigger("original");
                const admitted = gate(policy, original, false);
                expect(admitted._tag === "Admitted" && admitted.strength).toBe(
                    "inferred"
                );
                expect(yield* engine.receive(original)).toBe("accepted");
                yield* engine.report("k-original", {
                    state: "ready",
                    text: "Done.",
                });
                const ended = yield* store.ticket("k-original");
                expect(ended?.ended?.by).toBe("executor");
                expect(ended?.mandate.strength).toBe("inferred");

                const changed: PolicyConfig = {
                    ...policy,
                    mode: "off",
                    rules: [{ ...rule, enabled: false }],
                    sources: {
                        teams: {
                            allowed: [{ id: "alice" }],
                            bots: [],
                            admission: {},
                        },
                    },
                };

                yield* Ref.set(current, changed);

                if (ended === undefined)
                    throw new Error("Expected accepted ticket");
                expect(revalidate(changed, ended.mandate, true)).toBe(false);
                expect(yield* engine.receive(trigger("later"))).not.toBe(
                    "followup"
                );
                // The message is assessed on its own (here a fresh Ticket); the old inferred one stays ended.
                expect(
                    (yield* Ref.get(starts)).filter((id) => id === "k-original")
                ).toEqual(["k-original"]);
                expect((yield* store.ticket("k-original"))?.ended?.by).toBe(
                    "executor"
                );
            })
    );

    it.effect(
        "B2 fixed: an answer during card delivery counts, because the request is registered first",
        () =>
            Effect.gen(function* () {
                const context = yield* Layer.build(
                    Approvals.layer.pipe(
                        Layer.provide(MemoryApprovalLog),
                        Layer.provideMerge(MemoryTimers)
                    )
                );

                const approvals = yield* Approvals.pipe(
                    Effect.provideContext(context)
                );

                const early = yield* Ref.make<ReadonlyArray<boolean>>([]);

                const channels = Layer.mergeAll(
                    outboxOf((message) =>
                        Effect.gen(function* () {
                            const accepted = yield* approvals.answer(
                                {
                                    approvalId: message.approvalId ?? "missing",
                                    verdict: "approve",
                                },
                                [message.channel]
                            );

                            yield* Ref.update(early, (all) => [
                                ...all,
                                accepted,
                            ]);
                        })
                    ),
                    sourceFacts()
                );

                const running = yield* authorize({
                    ticket,
                    callId: "call",
                    tool: "write",
                    args: {},
                }).pipe(
                    Effect.provide(
                        Layer.merge(
                            channels,
                            // Alice is on the list here: the Ticket she asked for holds, so the guard asks.
                            Layer.succeed(PolicySource, {
                                current: Effect.succeed({
                                    ...policy,
                                    sources: {
                                        ...policy.sources,
                                        teams: {
                                            allowed: [{ id: "alice" }],
                                            bots: [],
                                            admission: {},
                                        },
                                    },
                                }),
                            })
                        )
                    ),
                    Effect.provideContext(context),
                    Effect.forkScoped
                );

                const result = yield* Fiber.join(running);

                expect(yield* Ref.get(early)).toEqual([true]);
                expect(result.allowed).toBe(true);
                expect(result.reason).toBe("approved");
                expect(yield* approvals.pending).toEqual([]);
            })
    );

    const waitFor = (approvals: Approvals["Service"]) =>
        approvals
            .request(
                {
                    id: "k-original:call",
                    ticketId: ticket.id,
                    tool: "write",
                    summary: "production",
                    channels: ticket.channels,
                },
                "30 minutes",
                Effect.void
            )
            .pipe(Effect.forkScoped);

    const allowReviewer = (current: Ref.Ref<PolicyConfig>) =>
        Ref.set(current, {
            ...policy,
            sources: {
                ...policy.sources,
                teams: {
                    allowed: [{ id: "reviewer" }],
                    bots: [],
                    admission: {},
                },
            },
        });

    for (const source of ["teams", "other"]) {
        it.effect(
            `B3 fixed: an allowed person on ${source} cannot approve from a different conversation`,
            () =>
                Effect.gen(function* () {
                    const { engine, store, approvals, current } =
                        yield* harness();

                    yield* allowReviewer(current);
                    yield* store.saveTicket(ticket);

                    const waiting = yield* waitFor(approvals);

                    yield* approvals.pending.pipe(
                        Effect.repeat({ until: (list) => list.length > 0 })
                    );

                    const unrelated: Trigger = {
                        ...trigger(`answer-${source}`),
                        source,
                        threads: [`${source}:unrelated`],
                        actor: { source, id: "reviewer", human: true },
                        channels: [{ source, address: "unrelated" }],
                        text: "approve k-original:call",
                    };

                    expect(ticket.channels).not.toContainEqual(
                        unrelated.channels[0]
                    );
                    expect(yield* engine.receive(unrelated)).not.toBe(
                        "approval"
                    );
                    expect(
                        (yield* approvals.pending).map((item) => item.id)
                    ).toEqual(["k-original:call"]);

                    yield* approvals.expire("k-original:call");
                    expect(yield* Fiber.join(waiting)).toBe("expired");
                })
        );
    }

    it.effect(
        "B3 fixed: an allowed person in the ticket's conversation can approve",
        () =>
            Effect.gen(function* () {
                const { engine, store, approvals, current } = yield* harness();

                yield* allowReviewer(current);
                yield* store.saveTicket(ticket);

                const waiting = yield* waitFor(approvals);

                yield* approvals.pending.pipe(
                    Effect.repeat({ until: (list) => list.length > 0 })
                );

                const answer: Trigger = {
                    ...trigger("answer-same"),
                    actor: { source: "teams", id: "reviewer", human: true },
                    text: "approve k-original:call",
                };

                expect(yield* engine.receive(answer)).toBe("approval");
                expect(yield* Fiber.join(waiting)).toBe("approve");
            })
    );
});
