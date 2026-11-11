// Engine tests of the Ticket lifecycle fixes: decisions read the Ticket in their own transaction, only a started
// Assignment reports, a wait belongs to its Assignment, and the messages that open a Ticket belong to it.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment } from "../src/core/ports.ts";
import { engineHarness } from "./support/harness.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [],
};

const message = (id: string, text = "please fix checkout"): Trigger => ({
    id,
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text,
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-07T00:00:00Z",
});

const accept = Assessment.Accept({
    title: "Fix checkout",
    scope: "fix checkout",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

const harness = engineHarness(policy, accept);

describe("Ticket lifecycle in the Engine", () => {
    it.effect("refuses a Report from an Assignment that never started", () =>
        Effect.gen(function* () {
            const { engine, store } = yield* harness;

            yield* engine.receive(message("m1"));

            const outcome = yield* engine.reportAs("k-m1", "k-m1:a0", {
                state: "ready",
                text: "done",
            });

            expect(outcome).toBe("stale");
            expect((yield* store.ticket("k-m1"))?.ended).toBeUndefined();
        })
    );

    it.effect("gives the messages that open a Ticket to that Ticket", () =>
        Effect.gen(function* () {
            const { engine, store } = yield* harness;

            yield* engine.receive(message("m1"));

            expect((yield* store.disposition("m1"))?.owners).toEqual(["k-m1"]);
        })
    );

    it.effect(
        "does not turn a Ticket that completed during the Eval into a stopped one",
        () =>
            Effect.gen(function* () {
                const { engine, store, assessment, assessing } = yield* harness;

                yield* engine.receive(message("m1"));
                yield* engine.receive(message("m2", "stop"));

                // The agent hands the stop request to Eval. The Eval sees the Ticket open; the Ticket completes
                // before the Eval's decision commits.
                yield* Ref.set(
                    assessment,
                    Assessment.Stop({ ticketId: "k-m1", reason: "stop it" })
                );
                yield* Ref.set(
                    assessing,
                    Effect.asVoid(
                        engine.report("k-m1", { state: "ready", text: "done" })
                    )
                );
                yield* engine.handback("k-m1", "m2", "asks to stop");

                const decided = yield* store.decisions("teams:c1").pipe(
                    Effect.repeat({
                        until: (all) =>
                            all.some((entry) => entry.triggerId === "m2"),
                    })
                );

                expect(
                    decided.find((entry) => entry.triggerId === "m2")?.kind
                ).toBe("ignore");
                expect((yield* store.ticket("k-m1"))?.ended).toMatchObject({
                    by: "executor",
                    outcome: "completed",
                });
            })
    );

    it.effect(
        "leaves a Ticket alone at restart when it ended after the snapshot",
        () =>
            Effect.gen(function* () {
                const { engine, store, stale } = yield* harness;

                yield* engine.receive(message("m1"));

                yield* engine.report("k-m1", {
                    state: "progress",
                    text: "working",
                });

                // Running and not settled: by itself, the restart rule would replace the Assignment.
                const before = yield* store.ticket("k-m1");

                yield* engine.stop("k-m1", "stopped by a person");

                // `recover` lists the Ticket as it was before it ended.
                yield* Ref.set(stale, before === undefined ? [] : [before]);
                yield* engine.recover;

                const after = yield* store.ticket("k-m1");

                expect(after?.ended?.outcome).toBe("stopped");
                expect(after?.assignments).toHaveLength(1);
            })
    );

    it.effect(
        "ends the wait of a replaced Assignment: no one is asked about it later",
        () =>
            Effect.gen(function* () {
                const { engine, store, timers, sent, fire } = yield* harness;

                yield* engine.receive(message("m1"));
                yield* engine.report("k-m1", {
                    state: "ready",
                    text: "fixed",
                    verify: { thread: "datadog:monitor:7", minutes: 30 },
                });

                // A person's message reaches the running agent after the result, so a restart replaces it.
                yield* engine.receive(message("m2", "it is still slow"));
                yield* engine.inputsDelivered("k-m1", "k-m1:a0", ["m2"]);
                yield* engine.recover;

                const ticket = yield* store.ticket("k-m1");

                expect(
                    ticket?.assignments?.map((entry) => entry.state)
                ).toEqual(["ended", "pending"]);
                expect(ticket?.verifying).toBeUndefined();

                const verify = (yield* timers.due(
                    Number.MAX_SAFE_INTEGER
                )).filter((timer) => timer.id === "verify:k-m1");

                expect(verify).toEqual([]);

                // Every due timer fires through the production handlers: still no one is asked.
                yield* fire();

                const asked = (yield* Ref.get(sent)).filter((out) =>
                    out.text.includes("did not confirm")
                );

                expect(asked).toEqual([]);
            })
    );

    it.effect(
        "gives the Ticket the event that says the problem is back, so its agent can hand it back",
        () =>
            Effect.gen(function* () {
                const { engine, store } = yield* harness;

                yield* engine.receive(message("m1"));
                yield* engine.report("k-m1", {
                    state: "ready",
                    text: "fixed",
                    verify: { thread: "datadog:monitor:7", minutes: 30 },
                });

                const { addressed: _none, ...event } = message(
                    "d1",
                    "monitor 7 alerts again"
                );

                yield* engine.receive({
                    ...event,
                    source: "datadog",
                    threads: ["datadog:monitor:7"],
                    actor: { source: "datadog", id: "", human: false },
                    scope: { row: "events", observed: true },
                    signal: "failing",
                    channels: [],
                });

                expect(
                    (yield* store.ticket("k-m1"))?.verifying
                ).toBeUndefined();
                expect((yield* store.disposition("d1"))?.owners).toEqual([
                    "k-m1",
                ]);
            })
    );
});
