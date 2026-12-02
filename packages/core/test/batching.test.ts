// Tests of Eval batching: the queue rules of a Thread, and the Engine's Eval loop.
import { describe, expect, it } from "@effect/vitest";
import { engineHarness } from "./support/harness.ts";
import { Deferred, Effect, Fiber, Ref } from "effect";
import { TestClock } from "effect/testing";
import {
    claimed,
    enqueued,
    MAX_EXPIRIES,
    outOfRetries,
    primaryOf,
    requeued,
    settled,
} from "../src/core/batch.ts";
import type { Thread } from "../src/core/models/thread.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment, type Candidate } from "../src/core/ports.ts";

const thread: Thread = { key: "t", triggerIds: [], members: {}, ended: [] };

const message = (id: string, text: string): Trigger => ({
    id,
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true, name: "Alice" },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text,
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-06T00:00:00Z",
});

describe("queue rules", () => {
    it("adds a Trigger once, and takes the whole queue as one batch", () => {
        const queued = enqueued(enqueued(enqueued(thread, "a"), "b"), "a");
        const next = claimed(queued);

        expect(next.batch).toEqual(["a", "b"]);
        expect(next.thread.queued).toEqual([]);
        expect(next.thread.evaluating).toEqual(["a", "b"]);
        expect(claimed(next.thread).batch).toEqual([]);
    });

    it("puts a requeued batch before the Triggers that came later", () => {
        const running = { ...thread, evaluating: ["a", "b"], queued: ["c"] };
        const back = requeued(running, true);

        expect(back.queued).toEqual(["a", "b", "c"]);
        expect(back.evaluating).toBeUndefined();
        expect(back.expired).toBe(1);
        expect(requeued(running, false).expired).toBe(0);
    });

    it("runs out of retries after MAX_EXPIRIES expiries, and a Decision resets the count", () => {
        const tired = { ...thread, expired: MAX_EXPIRIES };

        expect(outOfRetries(tired)).toBe(true);
        expect(outOfRetries(settled(tired))).toBe(false);
    });

    it("takes the latest explicit Trigger as the primary one", () => {
        const basis = {
            via: "addressed",
            source: "teams",
            row: "ops",
        } as const;

        const entry = (id: string, strength: "explicit" | "inferred") => ({
            trigger: message(id, id),
            strength,
            basis,
        });

        const primary = primaryOf([
            entry("a", "explicit"),
            entry("b", "explicit"),
            entry("c", "inferred"),
        ]);

        expect(primary?.trigger.id).toBe("b");
        expect(
            primaryOf([entry("x", "inferred"), entry("y", "inferred")])?.trigger
                .id
        ).toBe("y");
        expect(primaryOf([])).toBeUndefined();
    });
});

const basePolicy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [],
};

const accept = Assessment.Accept({
    title: "Work",
    scope: "Do the work",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

/** The Engine (`engineHarness`) with an assessor that the test controls, the candidates it received, and the Inputs
 * of each started Ticket. */
const harness = (
    assess: (candidate: Candidate) => Effect.Effect<Assessment>,
    more: { readonly expired?: Effect.Effect<void> } = {}
) =>
    Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<ReadonlyArray<string>>>(
            []
        );

        const { engine, store, assessed, policy } = yield* engineHarness(
            basePolicy,
            accept,
            {
                assess,
                ...more,
                executor: {
                    start: (_ticket, inputs) =>
                        Ref.update(started, (all) => [
                            ...all,
                            inputs.map((input) => input.id),
                        ]),
                },
            }
        );

        return { engine, store, candidates: assessed, policy, started };
    });

describe("Eval loop", () => {
    it.effect(
        "queues messages that arrive during an Eval, and assesses them as one batch",
        () =>
            Effect.gen(function* () {
                const gate = yield* Deferred.make<void>();
                const calls = yield* Ref.make(0);

                const { engine, store, candidates, started } = yield* harness(
                    () =>
                        Effect.gen(function* () {
                            // The first assessment waits for the test; later ones answer at once.
                            if (
                                (yield* Ref.getAndUpdate(
                                    calls,
                                    (n) => n + 1
                                )) === 0
                            )
                                yield* Deferred.await(gate);

                            return accept;
                        })
                );

                const first = yield* engine
                    .receive(message("m1", "the build is red"))
                    .pipe(Effect.forkChild);

                yield* Effect.yieldNow;

                // Two messages arrive while the first Eval runs.
                expect(
                    yield* engine.receive(message("m2", "also the deploy"))
                ).toBe("queued");
                expect(
                    yield* engine.receive(message("m3", "and staging"))
                ).toBe("queued");

                yield* Deferred.succeed(gate, undefined);

                expect(yield* Fiber.join(first)).toBe("accepted");

                const seen = (yield* Ref.get(candidates)).map((candidate) =>
                    candidate.batch.map((trigger) => trigger.id)
                );

                expect(seen).toEqual([["m1"], ["m2", "m3"]]);
                expect(yield* Ref.get(started)).toEqual([["m1"], ["m2", "m3"]]);

                const decisions = yield* store.decisions("teams:c1");

                const batched = decisions.find(
                    (decision) => decision.triggerId === "m3"
                );

                expect(batched?.triggerIds).toEqual(["m2", "m3"]);
                expect((yield* store.thread("teams:c1"))?.queued).toEqual([]);
            })
    );

    it.effect(
        "queues an expired Eval again twice, and records unavailable at the third expiry",
        () =>
            Effect.gen(function* () {
                const { engine, store, candidates } = yield* harness(
                    () => Effect.never
                );

                const fiber = yield* engine
                    .receive(message("m1", "hello?"))
                    .pipe(Effect.forkChild);

                for (let expiry = 0; expiry <= MAX_EXPIRIES; expiry++) {
                    yield* Effect.yieldNow;
                    yield* TestClock.adjust("3 minutes");
                }

                expect(yield* Fiber.join(fiber)).toBe("unavailable");
                expect((yield* Ref.get(candidates)).length).toBe(
                    MAX_EXPIRIES + 1
                );

                const decisions = yield* store.decisions("teams:c1");

                expect(decisions.map((decision) => decision.kind)).toEqual([
                    "unavailable",
                ]);
                expect(
                    (yield* store.thread("teams:c1"))?.expired
                ).toBeUndefined();
            })
    );

    it.effect(
        "tells the assessor each time it cuts an assessment that did not finish in time",
        () =>
            Effect.gen(function* () {
                const told = yield* Ref.make(0);

                const { engine } = yield* harness(() => Effect.never, {
                    expired: Ref.update(told, (count) => count + 1),
                });

                const fiber = yield* engine
                    .receive(message("m1", "hello?"))
                    .pipe(Effect.forkChild);

                yield* Effect.yieldNow;
                yield* TestClock.adjust("3 minutes");
                expect(yield* Ref.get(told)).toBe(1);
                yield* Fiber.interrupt(fiber);
            })
    );

    it.effect(
        "throws away a Decision made under an old Policy, and assesses the batch again",
        () =>
            Effect.gen(function* () {
                const calls = yield* Ref.make(0);

                const holder = yield* Ref.make<
                    Ref.Ref<PolicyConfig> | undefined
                >(undefined);

                const { engine, store, candidates, policy } = yield* harness(
                    () =>
                        Effect.gen(function* () {
                            // The Policy changes while the first assessment runs.
                            if (
                                (yield* Ref.getAndUpdate(
                                    calls,
                                    (n) => n + 1
                                )) === 0
                            ) {
                                const ref = yield* Ref.get(holder);

                                if (ref !== undefined)
                                    yield* Ref.update(
                                        ref,
                                        (p): PolicyConfig => ({
                                            ...p,
                                            mode: "auto",
                                        })
                                    );
                            }

                            return accept;
                        })
                );

                yield* Ref.set(holder, policy);

                expect(yield* engine.receive(message("m1", "do it"))).toBe(
                    "accepted"
                );
                expect(
                    (yield* Ref.get(candidates)).map(
                        (candidate) => candidate.policy.mode
                    )
                ).toEqual(["observe", "auto"]);
                expect((yield* store.decisions("teams:c1")).length).toBe(1);
            })
    );

    it.effect("after a restart, assesses again the batch of a cut Eval", () =>
        Effect.gen(function* () {
            const { engine, store, candidates } = yield* harness(() =>
                Effect.succeed(accept)
            );

            const cut = message("m1", "cut by a restart");

            // The state a crash left: the Trigger is stored, its Eval was running.
            yield* store.saveTrigger(cut);
            yield* store.saveThread({
                key: "teams:c1",
                triggerIds: ["m1"],
                members: {},
                ended: [],
                evaluating: ["m1"],
            });

            yield* engine.recover;

            expect(
                (yield* Ref.get(candidates)).map(
                    (candidate) => candidate.trigger.id
                )
            ).toEqual(["m1"]);
            expect(
                (yield* store.decisions("teams:c1")).map(
                    (decision) => decision.kind
                )
            ).toEqual(["accept"]);
            expect(yield* store.activeThreads).toEqual([]);
        })
    );
});
