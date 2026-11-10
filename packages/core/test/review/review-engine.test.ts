// Regression tests from the 2026-11-06 review: the Engine on the memory Store (R1, R6, R7, R8, R10, R11, R12).
import { describe, expect, it } from "@effect/vitest";
import { engineHarness } from "../support/harness.ts";
import { Deferred, Effect, Fiber, Ref } from "effect";
import type { Trigger } from "../../src/core/models/trigger.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import { Assessment, AssessorError, Store } from "../../src/core/ports.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [
        {
            id: "alerts",
            name: "Alert triage",
            enabled: true,
            instruction: "Triage alerts.",
        },
    ],
    sources: {
        teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
        datadog: {
            allowed: [],
            bots: [],
            admission: { monitors: { unlistedUnaddressed: "inferred" } },
        },
    },
    tools: [],
};

const message = (id: string, patch: Partial<Trigger> = {}): Trigger => ({
    id,
    source: "teams",
    threads: ["teams:c1:root"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "why is checkout slow?",
    channels: [{ source: "teams", address: "c1;root" }],
    at: "2026-11-05T00:00:00Z",
    ...patch,
});

const accept = Assessment.Accept({
    title: "Checkout latency",
    scope: "Answer the question",
    rules: ["alerts"],
    acknowledgement: "Looking at checkout latency.",
    reason: "asked",
});

/** The Engine with fakes (`engineHarness`), and what the Executor got. */
const harness = (assessment: Assessment, config: PolicyConfig = policy) =>
    harnessWith(Effect.succeed(assessment), config);

const harnessWith = (
    assessed: Effect.Effect<Assessment, AssessorError>,
    config: PolicyConfig,
    wrapStore: (store: Store["Service"]) => Store["Service"] = (store) => store
) =>
    Effect.gen(function* () {
        const started = yield* Ref.make<ReadonlyArray<string>>([]);
        const delivered = yield* Ref.make<ReadonlyArray<string>>([]);
        const unread = yield* Ref.make<ReadonlyArray<string>>([]);

        const harness = yield* engineHarness(config, accept, {
            executor: {
                start: (ticket) =>
                    Ref.update(started, (all) => [...all, ticket.id]),
                deliver: (_ticket, inputs) =>
                    Ref.update(delivered, (all) => [
                        ...all,
                        ...inputs.map((input) => input.id),
                    ]),
                unread: () => Ref.get(unread),
            },
            store: wrapStore,
            assess: () => assessed,
        });

        return { ...harness, started, delivered, unread };
    });

describe("review regressions: engine", () => {
    it.effect(
        "observe must not claim invalid rule matches would be accepted",
        () =>
            Effect.gen(function* () {
                const { engine, store } = yield* harness(
                    Assessment.Accept({ ...accept, rules: ["nonexistent"] })
                );

                const { addressed: _addressed, ...alert } = message("a1", {
                    source: "datadog",
                    threads: ["datadog:monitor:42"],
                    actor: { source: "datadog", id: "", human: false },
                    scope: { row: "monitors", observed: true },
                });

                yield* engine.receive(alert);
                expect(
                    (yield* store.decisions("datadog:monitor:42"))[0]
                        ?.wouldAccept
                ).toBe(false);
            })
    );
    it.effect("accept retains the assessor reason", () =>
        Effect.gen(function* () {
            const { engine, store } = yield* harness(accept);
            yield* engine.receive(message("m1"));
            expect((yield* store.decisions("teams:c1:root"))[0]?.reason).toBe(
                "asked"
            );
        })
    );
    it.effect(
        "recovery runs the Eval of a trigger admitted just before a crash",
        () =>
            Effect.gen(function* () {
                const { engine, store, started } = yield* harness(accept);
                // Admission and routing are one transaction; the crash comes before the Eval runs.
                expect(yield* engine.admit(message("m1"))).toBe("queued");
                expect((yield* store.thread("teams:c1:root"))?.queued).toEqual([
                    "m1",
                ]);
                yield* engine.recover;
                const retry = yield* engine.receive(message("m1"));
                expect({ retry, started: yield* Ref.get(started) }).toEqual({
                    retry: "duplicate",
                    started: ["k-m1"],
                });
            })
    );
    it.effect("attach promotes a context subscription to ownership", () =>
        Effect.gen(function* () {
            const answer = yield* Ref.make<Assessment>(accept);

            const { engine, store } = yield* harnessWith(
                Ref.get(answer),
                policy
            );

            yield* engine.receive(message("m1"));
            yield* engine.follow("k-m1", "teams:c2");
            yield* Ref.set(
                answer,
                Assessment.Attach({ ticketId: "k-m1", reason: "same work" })
            );
            expect(
                yield* engine.receive(message("m2", { threads: ["teams:c2"] }))
            ).toBe("attached");
            expect((yield* store.thread("teams:c2"))?.members["k-m1"]).toBe(
                "participant"
            );
        })
    );
    it.effect("concurrent duplicate intake records the trigger once", () =>
        Effect.gen(function* () {
            const both = yield* Deferred.make<void>();
            let readers = 0;

            const { engine, store } = yield* harnessWith(
                Effect.succeed(accept),
                policy,
                (base) => ({
                    ...base,
                    trigger: (id) =>
                        Effect.gen(function* () {
                            const found = yield* base.trigger(id);

                            if (id === "m1" && found === undefined) {
                                readers++;

                                if (readers === 2)
                                    yield* Deferred.succeed(both, undefined);
                                yield* Deferred.await(both);
                            }

                            return found;
                        }),
                })
            );

            yield* Effect.all(
                [engine.receive(message("m1")), engine.receive(message("m1"))],
                { concurrency: "unbounded" }
            );
            expect((yield* store.thread("teams:c1:root"))?.triggerIds).toEqual([
                "m1",
            ]);
        })
    );
    it.effect(
        "a person's stop request goes back to Eval, and Eval stops the Ticket",
        () =>
            Effect.gen(function* () {
                const answer = yield* Ref.make<Assessment>(accept);

                const { engine, store, delivered } = yield* harnessWith(
                    Ref.get(answer),
                    policy
                );

                yield* engine.receive(message("m1"));
                expect(
                    yield* engine.receive(
                        message("m2", { text: "stop working on this" })
                    )
                ).toBe("followup");
                expect(yield* Ref.get(delivered)).toEqual(["m2"]);

                // The agent hands the request back; only Eval decides how the work ends (dsh).
                yield* Ref.set(
                    answer,
                    Assessment.Stop({
                        ticketId: "k-m1",
                        reason: "asked to stop",
                    })
                );
                expect(
                    yield* engine.handback("k-m1", "m2", "asks to stop")
                ).toBe(true);

                const ended = yield* store.ticket("k-m1").pipe(
                    Effect.repeat({
                        until: (ticket) => ticket?.ended !== undefined,
                    })
                );

                expect(ended?.ended?.by).toBe("person");
                expect(ended?.ended?.outcome).toBe("stopped");
                expect(
                    (yield* store.decisions("teams:c1:root")).find(
                        (decision) => decision.triggerId === "m2"
                    )?.kind
                ).toBe("stop");
                // A stopped Ticket does not resume on the next message.
                expect(
                    yield* engine.receive(
                        message("m3", { text: "and another thing" })
                    )
                ).not.toBe("followup");
            })
    );
    it.effect(
        "a message the Ticket never read goes to Eval when the Ticket ends",
        () =>
            Effect.gen(function* () {
                const answer = yield* Ref.make<Assessment>(accept);

                const { engine, store, unread } = yield* harnessWith(
                    Ref.get(answer),
                    policy
                );

                yield* engine.receive(message("m1"));
                yield* engine.receive(
                    message("m2", { text: "stop working on this" })
                );
                yield* Ref.set(unread, ["m2"]);
                yield* Ref.set(
                    answer,
                    Assessment.Ignore({
                        reason: "the work is done",
                    })
                );
                yield* engine.report("k-m1", { state: "ready", text: "done" });

                const decision = yield* store.decisions("teams:c1:root").pipe(
                    Effect.map((all) =>
                        all.find((entry) => entry.triggerId === "m2")
                    ),
                    Effect.repeat({ until: (found) => found !== undefined })
                );

                expect(decision?.reason).toBe("the work is done");
                expect(
                    (yield* store.disposition("m2"))?.handedBack.map(
                        (back) => back.ticketId
                    )
                ).toEqual(["k-m1"]);
            })
    );
    it.effect("answers an answer to an Approval that no longer waits", () =>
        Effect.gen(function* () {
            const { engine, approvals, sent } = yield* harness(accept);

            const waiting = yield* approvals
                .request(
                    {
                        id: "k-x:c1",
                        ticketId: "k-x",
                        tool: "jenkins_build_job",
                        summary: "",
                        channels: [{ source: "teams", address: "c1;root" }],
                    },
                    "30 minutes",
                    Effect.void
                )
                .pipe(Effect.forkScoped);

            yield* approvals.pending.pipe(
                Effect.repeat({ until: (list) => list.length > 0 })
            );
            // The run ends, and its wait with it.
            yield* Fiber.interrupt(waiting);

            expect(
                yield* engine.receive(
                    message("late", { text: "approve k-x:c1" })
                )
            ).toBe("approval");
            expect((yield* Ref.get(sent)).map((out) => out.text)).toEqual([
                "Approval k-x:c1 is no longer open: the host restarted or the work stopped. The agent asks again if it still needs it.",
            ]);
        })
    );
    it.effect("a Report of a replaced Assignment is refused", () =>
        Effect.gen(function* () {
            const { engine, store } = yield* harness(accept);
            yield* engine.receive(message("m1"));
            expect(
                (yield* store.ticket("k-m1"))?.assignments?.map((a) => a.id)
            ).toEqual(["k-m1:a0"]);
            // A late Report of an Assignment that does not run the Ticket changes nothing.
            expect(
                yield* engine.reportAs("k-m1", "k-m1:a9", {
                    state: "ready",
                    text: "stale",
                })
            ).toBe("stale");
            expect((yield* store.ticket("k-m1"))?.ended).toBeUndefined();
            expect((yield* store.ticket("k-m1"))?.reports).toEqual([]);
        })
    );
    it.effect("completing the work is not a revocation", () =>
        Effect.gen(function* () {
            const { engine, store } = yield* harness(accept);
            yield* engine.receive(message("m1"));
            yield* engine.report("k-m1", { state: "ready", text: "done" });
            expect((yield* store.ticket("k-m1"))?.ended?.by).toBe("executor");
        })
    );
});

it.effect(
    "recovery preserves an acceptance committed before batch settlement",
    () =>
        Effect.gen(function* () {
            const { engine, store } = yield* harness(accept);
            yield* engine.receive(message("m1"));
            const accepted = yield* store.ticket("k-m1");

            if (accepted === undefined)
                throw new Error("missing fixture ticket");
            yield* store.saveTicket({
                ...accepted,
                reports: [
                    {
                        state: "progress",
                        text: "already started",
                        at: "2026-11-06T00:00:00Z",
                    },
                ],
            });
            const thread = yield* store.thread("teams:c1:root");

            if (thread === undefined) throw new Error("missing fixture thread");
            // Acceptance is persisted; the crash prevented clearing the running batch.
            yield* store.saveThread({ ...thread, evaluating: ["m1"] });
            yield* engine.recover;
            expect(
                (yield* store.ticket("k-m1"))?.reports.map((r) => r.text)
            ).toEqual(["already started"]);
            expect((yield* store.thread("teams:c1:root"))?.members).toEqual({
                "k-m1": "participant",
            });
        })
);
