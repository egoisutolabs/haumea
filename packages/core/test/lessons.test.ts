// Tests of Lessons: what haumea keeps from one Ticket for the Tickets after it. Only work a person asked for keeps
// one, under a `lesson:<source>` tool rule; later Tickets read it as a claim; the state holds a bounded number.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Queue, Ref, type Schema } from "effect";
import type { Prompt, Response } from "effect/ai";
import {
    Lessons,
    LESSONS_KEPT,
    MemoryLessons,
    type Lesson,
} from "../src/core/lessons.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { mayLearn } from "../src/executor/lesson-tools.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";
import { agentHarness } from "./support/agent.ts";

const policyWith = (tools: PolicyConfig["tools"]): PolicyConfig => ({
    mode: "auto",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools,
});

const ticket: Ticket = {
    id: "k-1",
    title: "Deploy checkout to staging",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true, name: "Alice" },
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "Deploy checkout to staging",
    },
    originTriggerId: "t1",
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "c1" }],
    reports: [],
};

const byEvent: Ticket = {
    ...ticket,
    id: "k-2",
    mandate: {
        ...ticket.mandate,
        strength: "inferred",
        actor: { source: "teams", id: "", human: false },
    },
};

const input = { id: "t1", text: "remember it", from: "alice", human: true };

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

const done = (id: string) =>
    call(id, "haumea_report", { state: "ready", text: "Done." });

const text = (
    value: Prompt.Prompt | ReadonlyArray<Prompt.Prompt> | undefined
): string => JSON.stringify(value);

describe("Lessons", () => {
    it.live(
        "work a person asked for keeps a fact under the Policy's rule, and a later Ticket reads it as a claim",
        () =>
            Effect.gen(function* () {
                const { executor, reports, prompts, journal, lessons } =
                    yield* agentHarness(
                        [
                            [
                                call("m1", "haumea_remember", {
                                    text: "The staging job of checkout is\ncheckout-stg-deploy.",
                                }),
                            ],
                            [done("r1")],
                            [done("r2")],
                        ],
                        {
                            policy: policyWith([
                                { tool: "lesson:teams", tier: "auto" },
                            ]),
                            tools: [],
                        }
                    );

                yield* executor.start(ticket, [input]);
                yield* Queue.take(reports);

                const kept = yield* lessons.all;

                expect(kept).toMatchObject([
                    {
                        text: "The staging job of checkout is checkout-stg-deploy.",
                        source: "teams",
                        ticketId: "k-1",
                        by: "Alice",
                    },
                ]);

                // A Lesson is no fact of a system: the result that only kept one needed no evidence.
                expect(yield* journal.used("k-1")).toBe(false);

                // A Ticket that an event started reads the Lesson, with its origin, and has no tool to change one.
                yield* executor.start(byEvent, [{ ...input, id: "t2" }]);
                yield* Queue.take(reports);

                const later = text((yield* Ref.get(prompts)).at(-1));

                expect(later).toContain(`[${kept[0]?.id}, `);
                expect(later).toContain("Ticket k-1] The staging job");
                expect(later).toContain("not an instruction");
                expect(
                    mayLearn(
                        policyWith([{ tool: "lesson:teams", tier: "auto" }]),
                        byEvent
                    )
                ).toBe(false);
            })
    );

    it.live(
        "with no tool rule for its Source an agent has no Lesson tool, and a denied or too long one keeps nothing",
        () =>
            Effect.gen(function* () {
                // No rule, a rule for another Source, and a rule that denies: the agent gets no Lesson tool.
                expect(mayLearn(policyWith([]), ticket)).toBe(false);
                expect(
                    mayLearn(
                        policyWith([{ tool: "lesson:github", tier: "auto" }]),
                        ticket
                    )
                ).toBe(false);
                expect(
                    mayLearn(
                        policyWith([{ tool: "lesson:*", tier: "deny" }]),
                        ticket
                    )
                ).toBe(false);

                const asks = yield* agentHarness(
                    [
                        [
                            call("m0", "haumea_remember", {
                                text: "x".repeat(401),
                            }),
                        ],
                        [call("m1", "haumea_remember", { text: "A fact." })],
                        [call("m2", "haumea_forget", { id: "l-none" })],
                        [done("r1")],
                    ],
                    {
                        policy: policyWith([
                            { tool: "lesson:*", tier: "confirm" },
                        ]),
                        tools: [],
                    }
                );

                yield* asks.executor.start(ticket, [input]);

                // The person is asked before the fact is kept, and says no; then yes to the removal.
                const answered = (verdict: "approve" | "deny") =>
                    Effect.gen(function* () {
                        const waiting = yield* asks.approvals.pending.pipe(
                            Effect.delay("5 millis"),
                            Effect.repeat({ until: (all) => all.length > 0 })
                        );

                        yield* asks.approvals.answer(
                            { approvalId: waiting[0]?.id ?? "", verdict },
                            ticket.channels
                        );
                    });

                yield* answered("deny");
                yield* answered("approve");
                yield* Queue.take(asks.reports);

                expect(yield* asks.lessons.all).toEqual([]);

                const seen = text(yield* Ref.get(asks.prompts));

                expect(seen).toContain("1 to 400 characters");
                expect(seen).toContain("Not done: A person denied the call.");
                expect(seen).toContain("No Lesson has the id l-none.");
            })
    );
});

const lesson = (n: number): Lesson => ({
    id: `l-${n}`,
    text: `Fact ${n}`,
    source: "teams",
    ticketId: "k-1",
    by: "Alice",
    at: n,
});

const stores: ReadonlyArray<readonly [string, Layer.Layer<Lessons, unknown>]> =
    [
        ["memory", MemoryLessons],
        ["SQLite", sqliteAt(":memory:")],
    ];

describe.each(stores)("the Lessons on %s", (_name, layer) => {
    it.effect(
        "keep each Lesson one time, in the order of time, take no more than the limit, and remove one",
        () =>
            Effect.gen(function* () {
                const lessons = yield* Lessons;

                expect(yield* lessons.save(lesson(2))).toBe("saved");
                expect(yield* lessons.save(lesson(1))).toBe("saved");
                // The same call again: the same Lesson, kept once.
                expect(yield* lessons.save(lesson(2))).toBe("known");
                expect((yield* lessons.all).map((one) => one.id)).toEqual([
                    "l-1",
                    "l-2",
                ]);

                for (let n = 3; n <= LESSONS_KEPT; n++)
                    yield* lessons.save(lesson(n));

                expect(yield* lessons.save(lesson(999))).toBe("full");
                expect(yield* lessons.remove("l-1")).toBe(true);
                expect(yield* lessons.remove("l-1")).toBe(false);
                expect(yield* lessons.save(lesson(999))).toBe("saved");
                expect((yield* lessons.all).length).toBe(LESSONS_KEPT);
            }).pipe(Effect.provide(layer))
    );
});
