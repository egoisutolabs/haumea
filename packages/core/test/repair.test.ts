// Tests of the self-repair pass and the stall watch: work that no record owns is queued again, at most twice.
import { describe, expect, it } from "@effect/vitest";
import { engineHarness } from "./support/harness.ts";
import { Effect, Ref } from "effect";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import type { Owed } from "../src/core/lifecycle/restart.ts";
import { Assessment } from "../src/core/ports.ts";
import { waitingOf } from "../src/core/stage.ts";
import { stallOf } from "../src/core/watch.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [],
};

const message: Trigger = {
    id: "m1",
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "is checkout ok?",
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-06T00:00:00Z",
};

const accept = Assessment.Accept({
    title: "Checkout",
    scope: "Answer",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

const harness = Effect.gen(function* () {
    const started = yield* Ref.make<ReadonlyArray<string>>([]);
    const owed = yield* Ref.make<Owed>({ launch: false, delivery: false });

    const { engine, store, sent, stale } = yield* engineHarness(
        policy,
        accept,
        {
            executor: {
                start: (ticket) =>
                    Ref.update(started, (all) => [...all, ticket.id]),
                holds: () => Ref.get(owed),
            },
        }
    );

    return { engine, store, started, sent, owed, stale };
});

describe("self-repair", () => {
    it.effect(
        "decides a finding again in its transaction: a launch that started since the pass is not launched again",
        () =>
            Effect.gen(function* () {
                const { engine, store, started, stale } = yield* harness;

                yield* engine.receive(message);

                // The first pass notes the lost launch; the second, from a snapshot that still shows it pending,
                // would repair it.
                yield* engine.repair;
                yield* Ref.set(stale, yield* store.tickets);
                yield* engine.assignmentStarted("k-m1", "k-m1:a0");
                yield* engine.repair;

                expect(yield* Ref.get(started)).toEqual(["k-m1"]);
                expect((yield* store.ticket("k-m1"))?.repairs).toBeUndefined();
            })
    );

    it.effect(
        "queues a lost launch again on the second finding, and gives up after two repairs",
        () =>
            Effect.gen(function* () {
                const { engine, store, started, sent } = yield* harness;

                yield* engine.receive(message);
                expect(yield* Ref.get(started)).toEqual(["k-m1"]);

                // The launch effect is gone. The first pass only notes it.
                yield* engine.repair;
                expect(yield* Ref.get(started)).toEqual(["k-m1"]);

                yield* engine.repair;
                expect(yield* Ref.get(started)).toEqual(["k-m1", "k-m1"]);

                yield* engine.repair;
                yield* engine.repair;
                expect((yield* store.ticket("k-m1"))?.repairs?.length).toBe(2);

                // A third repair is refused: the Ticket reports blocked, and later passes leave it alone.
                yield* engine.repair;
                yield* engine.repair;
                yield* engine.repair;

                const ticket = yield* store.ticket("k-m1");

                expect(ticket?.reports.map((entry) => entry.state)).toEqual([
                    "blocked",
                ]);
                expect(ticket?.repairs?.length).toBe(2);
                expect(
                    (yield* Ref.get(sent)).map((out) => out.purpose)
                ).toEqual(["attention"]);
            })
    );

    it.effect("replaces a running Assignment that no session runs", () =>
        Effect.gen(function* () {
            const { engine, store } = yield* harness;

            yield* engine.receive(message);
            yield* engine.assignmentStarted("k-m1", "k-m1:a0");
            yield* engine.inputsDelivered("k-m1", "k-m1:a0", ["m1"]);
            yield* engine.repair;
            yield* engine.repair;

            const ticket = yield* store.ticket("k-m1");

            expect(
                ticket?.assignments?.map((entry) => [
                    entry.id,
                    entry.endedReason,
                ])
            ).toEqual([
                ["k-m1:a0", "stalled"],
                ["k-m1:a1", undefined],
            ]);
            expect(ticket?.repairs?.map((entry) => entry.kind)).toEqual([
                "run",
            ]);
        })
    );

    it.effect("leaves an Assignment alone while a session runs it", () =>
        Effect.gen(function* () {
            const { engine, store, owed } = yield* harness;

            yield* engine.receive(message);
            yield* engine.assignmentStarted("k-m1", "k-m1:a0");
            yield* engine.inputsDelivered("k-m1", "k-m1:a0", ["m1"]);
            yield* Ref.set(owed, {
                launch: false,
                delivery: false,
                session: "k-m1:a0",
            });
            yield* engine.repair;
            yield* engine.repair;

            expect((yield* store.ticket("k-m1"))?.repairs).toBeUndefined();
        })
    );

    it.effect(
        "replaces a running Assignment whose session has no live run fiber",
        () =>
            Effect.gen(function* () {
                const { engine, store, owed } = yield* harness;

                yield* engine.receive(message);
                yield* engine.assignmentStarted("k-m1", "k-m1:a0");
                yield* engine.inputsDelivered("k-m1", "k-m1:a0", ["m1"]);
                // The session is still there, but its runs ended without a Report: nothing runs the Assignment.
                yield* Ref.set(owed, {
                    launch: false,
                    delivery: false,
                    session: "k-m1:a0",
                    running: false,
                });
                yield* engine.repair;
                yield* engine.repair;

                const ticket = yield* store.ticket("k-m1");

                expect(ticket?.repairs?.map((entry) => entry.kind)).toEqual([
                    "run",
                ]);
                expect(
                    ticket?.assignments?.map((entry) => entry.endedReason)
                ).toEqual(["stalled", undefined]);
            })
    );
});

const running: Ticket = {
    id: "k-1",
    title: "Checkout",
    mandate: {
        policyVersion: "p",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true },
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "Answer",
    },
    originTriggerId: "m1",
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "c1" }],
    reports: [],
    assignments: [
        {
            id: "k-1:a0",
            state: "running",
            createdAt: "2026-11-06T00:00:00.000Z",
        },
    ],
};

describe("stall watch", () => {
    const minute = 60_000;

    it("notes no progress for 15 minutes, once for each point of progress", () => {
        const live = {
            assignmentId: "k-1:a0",
            running: true,
            lastProgressAt: 0,
        };

        expect(stallOf(running, live, 14 * minute)).toBeUndefined();
        expect(stallOf(running, live, 16 * minute)?.id).toBe(
            "stall:k-1:k-1:a0:quiet:0"
        );
        expect(
            stallOf(
                running,
                { ...live, lastProgressAt: 10 * minute },
                16 * minute
            )
        ).toBeUndefined();
    });

    it("notes a tool call that runs for an hour, and a launch that waits 30 minutes", () => {
        const live = {
            assignmentId: "k-1:a0",
            running: true,
            lastProgressAt: 0,
            tool: { name: "jenkins_build_job", since: 0 },
        };

        expect(stallOf(running, live, 30 * minute)).toBeUndefined();
        expect(stallOf(running, live, 61 * minute)?.text).toContain(
            "jenkins_build_job"
        );

        const queued: Ticket = {
            ...running,
            assignments: [
                {
                    id: "k-1:a0",
                    state: "pending",
                    createdAt: new Date(0).toISOString(),
                },
            ],
        };

        expect(stallOf(queued, undefined, 31 * minute)?.id).toBe(
            "stall:k-1:k-1:a0:queued"
        );
    });
});

describe("waitingOf", () => {
    const at = (state: "waiting" | "blocked", deliveredAt?: string): Ticket => {
        const assignment = {
            id: "k-1:a0",
            state: "running" as const,
            createdAt: "2026-11-06T00:00:00.000Z",
            report: {
                state,
                text: "Which environment?",
                at: "2026-11-06T00:01:00.000Z",
            },
        };

        // An Input delivered after the Report supersedes it.
        return {
            ...running,
            assignments: [
                deliveredAt === undefined
                    ? assignment
                    : { ...assignment, deliveredAt },
            ],
        };
    };

    it("names who acts next, and lets a later Input supersede the Report", () => {
        expect(waitingOf(at("blocked"))).toEqual({
            on: "person",
            action: "answer: Which environment?",
        });
        expect(waitingOf(at("waiting")).on).toBe("event");
        expect(waitingOf(at("blocked", "2026-11-06T00:02:00.000Z"))).toEqual({
            on: "worker",
            action: "work",
        });
        expect(
            waitingOf(running, [
                {
                    id: "k-1:c1",
                    ticketId: "k-1",
                    tool: "jenkins_build_job",
                    summary: "job=deploy",
                    channels: [],
                },
            ]).action
        ).toBe("approve jenkins_build_job (job=deploy)");
    });
});
