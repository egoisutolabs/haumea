// Tests of watches (as Claude Code's Monitor): the host polls a read-only tool with no model until a condition holds,
// then wakes the agent with one Input; and a Ticket that watches or follows does not end at `ready`.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import { TestClock } from "effect/testing";
import type { AgentTool } from "../src/agent/tool.ts";
import type { Condition, WatchSpec } from "../src/core/models/watch.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment } from "../src/core/ports.ts";
import { holds, resultHash } from "../src/core/watch-condition.ts";
import { GateObjection, type CallGates } from "../src/executor/tool/gates.ts";
import { engineHarness } from "./support/harness.ts";

const policy = (tier: "read" | "confirm"): PolicyConfig => ({
    mode: "auto",
    rules: [],
    sources: {
        teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
    },
    tools: [{ tool: "build_status", tier }],
});

const person: Trigger = {
    id: "m1",
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "start the deploy and tell me when it finishes",
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-08T00:00:00Z",
};

const accept = Assessment.Accept({
    title: "Deploy",
    scope: "Run the deploy and report its result",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

const spec: WatchSpec = {
    tool: "build_status",
    args: { job: "deploy-api" },
    every: 60,
    until: { path: "result", in: ["SUCCESS", "FAILURE"] },
    minutes: 30,
    note: "the deploy build",
};

/** A fake read-only tool that answers the given results in order, then the last one again. */
const answering = (results: ReadonlyArray<readonly [string, boolean]>) =>
    Effect.gen(function* () {
        const calls = yield* Ref.make(0);

        const tool: AgentTool = {
            name: "build_status",
            description: "The status of a build.",
            parameters: { type: "object" },
            readOnlyHint: true,
            run: () =>
                Ref.getAndUpdate(calls, (count) => count + 1).pipe(
                    Effect.map((count) => {
                        const [text, isError] = results[
                            Math.min(count, results.length - 1)
                        ] ?? ["", false];

                        return { text, isError, terminate: false };
                    })
                ),
        };

        return { tool, calls };
    });

const opened = (
    results: ReadonlyArray<readonly [string, boolean]>,
    tier: "read" | "confirm" = "read",
    gates?: CallGates
) =>
    Effect.gen(function* () {
        const { tool, calls } = yield* answering(results);
        const delivered = yield* Ref.make<ReadonlyArray<string>>([]);

        const harness = yield* engineHarness(policy(tier), accept, {
            tools: [tool],
            gates,
            executor: {
                deliver: (_ticket, inputs) =>
                    Ref.update(delivered, (all) => [
                        ...all,
                        ...inputs.map((input) => input.text ?? input.id),
                    ]),
            },
        });

        expect(yield* harness.engine.receive(person)).toBe("accepted");

        return { ...harness, calls, delivered };
    });

describe("watch conditions", () => {
    it("reads a JSON result by path, a text result by contains, and changed against the first result", () => {
        const build = '{"result":"SUCCESS","jobs":[{"conclusion":"failure"}]}';

        const table: ReadonlyArray<readonly [Condition, string, boolean]> = [
            [{ path: "result", equals: "SUCCESS" }, build, true],
            [{ path: "result", in: ["FAILURE", "ABORTED"] }, build, false],
            [{ path: "jobs.0.conclusion", equals: "failure" }, build, true],
            [{ path: "jobs.3.conclusion", exists: true }, build, false],
            [{ path: "result", exists: true }, build, true],
            [{ path: "result", equals: "SUCCESS" }, "not json", false],
            [{ contains: "SUCCESS" }, build, true],
            [
                {
                    all: [
                        { contains: "SUCCESS" },
                        { path: "result", equals: "FAILURE" },
                    ],
                },
                build,
                false,
            ],
            [
                {
                    any: [
                        { contains: "nope" },
                        { path: "result", equals: "SUCCESS" },
                    ],
                },
                build,
                true,
            ],
        ];

        for (const [condition, text, expected] of table)
            expect([condition, holds(condition, text, undefined)]).toEqual([
                condition,
                expected,
            ]);

        const first = resultHash("queued");

        expect(holds({ changed: true }, "queued", first)).toBe(false);
        expect(holds({ changed: true }, "running", first)).toBe(true);
        // The first poll has nothing to compare with.
        expect(holds({ changed: true }, "running", undefined)).toBe(false);
    });
});

describe("watches", () => {
    it.effect(
        "polls with no model until the condition holds, then wakes the agent with one Input that cites the last call",
        () =>
            Effect.gen(function* () {
                const { raw, store, fire, poll, calls, delivered } =
                    yield* opened([
                        ['{"result":null}', false],
                        ['{"result":"SUCCESS"}', false],
                    ]);

                expect(yield* raw.watch("k-m1", spec)).toEqual({ id: "w1" });

                yield* fire();
                yield* poll;
                expect((yield* store.ticket("k-m1"))?.watches?.[0]?.polls).toBe(
                    1
                );

                yield* fire();
                yield* poll;

                const ticket = yield* store.ticket("k-m1");

                expect(yield* Ref.get(calls)).toBe(2);
                expect(ticket?.watches).toEqual([]);
                expect(ticket?.ended).toBeUndefined();

                const woke = (yield* Ref.get(delivered)).at(-1) ?? "";

                expect(woke).toContain(
                    "watch w1 (the deploy build): condition met after 2 polls"
                );
                expect(woke).toContain('[call k-m1/w1:2] {"result":"SUCCESS"}');
            })
    );

    it.effect(
        "keeps a Ticket open at ready while a watch runs, and says so to the person",
        () =>
            Effect.gen(function* () {
                const { engine, raw, store, sent } = yield* opened([
                    ['{"result":null}', false],
                ]);

                yield* raw.watch("k-m1", spec);
                yield* engine.report("k-m1", {
                    state: "ready",
                    text: "The deploy started.",
                });

                expect((yield* store.ticket("k-m1"))?.ended).toBeUndefined();
                expect((yield* Ref.get(sent)).at(-1)?.text).toContain(
                    "I keep watching: the deploy build (until "
                );
            })
    );

    it.effect(
        "stops after three failed polls in a row, and when the Policy no longer makes the tool read",
        () =>
            Effect.gen(function* () {
                const failing = yield* opened([["502 bad gateway", true]]);

                yield* failing.raw.watch("k-m1", spec);

                for (let attempt = 0; attempt < 3; attempt++) {
                    yield* failing.fire();
                    yield* failing.poll;
                }

                expect((yield* Ref.get(failing.delivered)).at(-1)).toContain(
                    "stopped, the tool failed 3 times: 502 bad gateway"
                );

                const changed = yield* opened([['{"result":null}', false]]);

                yield* changed.raw.watch("k-m1", spec);
                yield* Ref.set(changed.policy, policy("confirm"));
                yield* changed.fire();
                yield* changed.poll;

                expect(yield* Ref.get(changed.calls)).toBe(0);
                expect((yield* Ref.get(changed.delivered)).at(-1)).toContain(
                    "stopped, the Policy changed: build_status is confirm now"
                );
            })
    );

    it.effect(
        "stops a watch whose poll a gate refuses, without a call, and gives each poll its own call id",
        () =>
            Effect.gen(function* () {
                const seen = yield* Ref.make<ReadonlyArray<string>>([]);
                let frozen = false;

                const watched = yield* opened(
                    [['{"result":null}', false]],
                    "read",
                    {
                        before: (call) =>
                            Ref.update(seen, (all) => [
                                ...all,
                                call.callId,
                            ]).pipe(
                                Effect.as(
                                    frozen
                                        ? GateObjection.Refuse({
                                              why: "change freeze",
                                          })
                                        : undefined
                                )
                            ),
                        after: () => Effect.void,
                    }
                );

                yield* watched.raw.watch("k-m1", spec);
                yield* watched.fire();
                yield* watched.poll;

                expect(yield* Ref.get(watched.calls)).toBe(1);

                frozen = true;
                yield* watched.fire();
                yield* watched.poll;

                // The refused poll made no call: a watch is no way around a refusal.
                expect(yield* Ref.get(watched.calls)).toBe(1);
                expect(yield* Ref.get(seen)).toEqual([
                    "k-m1/w1:1",
                    "k-m1/w1:2",
                ]);
                expect((yield* Ref.get(watched.delivered)).at(-1)).toContain(
                    "stopped, change freeze"
                );
            })
    );

    it.effect(
        "ends at its deadline with the last result when no condition was given",
        () =>
            Effect.gen(function* () {
                const { raw, fire, poll, delivered } = yield* opened([
                    ['{"queue":4}', false],
                ]);

                const { until: _none, ...later } = spec;

                // One minute, one poll a minute: the first poll is at the deadline. A timer that fires early polls
                // again (the clock is checked again, not trusted); this one fires on time.
                yield* raw.watch("k-m1", { ...later, minutes: 1 });
                yield* fire();
                yield* poll;
                expect(yield* Ref.get(delivered)).toEqual([]);

                yield* TestClock.adjust("1 minute");
                yield* fire();
                yield* poll;

                expect((yield* Ref.get(delivered)).at(-1)).toContain(
                    "the time is up after 2 polls"
                );
            })
    );

    it.effect(
        "refuses a fourth watch and polls under 30 seconds apart, and the Ticket's end drops every watch timer",
        () =>
            Effect.gen(function* () {
                const { engine, raw, store, timers } = yield* opened([
                    ['{"result":null}', false],
                ]);

                expect(yield* raw.watch("k-m1", { ...spec, every: 5 })).toEqual(
                    {
                        refused: "every must be at least 30 seconds",
                    }
                );

                for (let index = 0; index < 3; index++)
                    yield* raw.watch("k-m1", spec);

                expect(yield* raw.watch("k-m1", spec)).toEqual({
                    refused: "a Ticket has at most 3 active watches",
                });
                expect(yield* raw.cancelWatch("k-m1", "w2")).toBe(true);
                expect(yield* raw.cancelWatch("k-m1", "w2")).toBe(false);

                const watchTimers = Effect.map(
                    timers.due(Number.MAX_SAFE_INTEGER),
                    (all) =>
                        all
                            .filter((timer) => timer.kind === "watch")
                            .map((timer) => timer.id)
                );

                expect(yield* watchTimers).toEqual([
                    "watch:k-m1:w1",
                    "watch:k-m1:w3",
                ]);

                yield* engine.report("k-m1", {
                    state: "dropped",
                    text: "Not mine.",
                });

                expect((yield* store.ticket("k-m1"))?.watches).toBeUndefined();
                expect(yield* watchTimers).toEqual([]);
            })
    );
});

describe("Threads a Source binds to a Ticket (dsh follows)", () => {
    it.effect(
        "keeps a ready Ticket open until the Thread it opened closes, then ends it with that outcome",
        () =>
            Effect.gen(function* () {
                const { engine, raw, store, sent } = yield* opened([]);

                expect(
                    yield* raw.bindThread("k-m1", "gh:acme/api#31", true)
                ).toBe(true);
                yield* engine.report("k-m1", {
                    state: "ready",
                    text: "Opened PR 31.",
                });

                expect((yield* store.ticket("k-m1"))?.ended).toBeUndefined();
                expect((yield* Ref.get(sent)).at(-1)?.text).toContain(
                    "The work ends when gh:acme/api#31 closes."
                );
                // The pull request's Thread reaches the Ticket as a participant.
                expect(
                    (yield* store.thread("gh:acme/api#31"))?.members
                ).toEqual({ "k-m1": "participant" });

                yield* raw.threadClosed(
                    "gh:acme/api#31",
                    "merged",
                    "2026-11-09T12:00:00Z"
                );

                const ended = yield* store.ticket("k-m1");

                expect(ended?.ended?.outcome).toBe("completed");
                expect(ended?.assignments?.at(-1)?.endedReason).toBe(
                    "gh:acme/api#31 merged"
                );
                expect(ended?.follows).toEqual([
                    {
                        thread: "gh:acme/api#31",
                        own: true,
                        closed: {
                            at: "2026-11-09T12:00:00Z",
                            outcome: "merged",
                        },
                    },
                ]);
            })
    );

    it.effect(
        "a close while the work still runs does not end the Ticket; its ready does, and a context follow never holds it",
        () =>
            Effect.gen(function* () {
                const { engine, raw, store } = yield* opened([]);

                yield* raw.bindThread("k-m1", "gh:acme/api#31", true);
                yield* raw.follow("k-m1", "github:workflow");
                yield* engine.assignmentStarted("k-m1", "k-m1:a0");
                yield* raw.threadClosed(
                    "gh:acme/api#31",
                    "closed",
                    "2026-11-09T12:00:00Z"
                );

                // Unfinished: the Assignment runs and has not settled.
                expect((yield* store.ticket("k-m1"))?.ended).toBeUndefined();

                yield* engine.report("k-m1", { state: "ready", text: "Done." });

                // Its Threads are done, so the ready ends it, context follow or not.
                expect((yield* store.ticket("k-m1"))?.ended?.outcome).toBe(
                    "completed"
                );
                expect(
                    yield* raw.bindThread("k-m1", "gh:acme/api#32", true)
                ).toBe(false);
            })
    );
});
