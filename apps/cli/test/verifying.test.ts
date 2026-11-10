// Tests of the verifying state: a `ready` result after a fix waits for the event that confirms it.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import { TestClock } from "effect/testing";
import type { Signal, Trigger } from "@haumea/core/core/models/trigger.ts";
import type { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { Assessment } from "@haumea/core/core/ports.ts";
import { waitingOf } from "@haumea/core/core/stage.ts";
import { transitionSignal } from "@haumea/datadog";
import { signalOf, type WebhookSettings } from "@haumea/webhook";
import { engineHarness } from "../../../packages/core/test/support/harness.ts";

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
    text: "checkout is slow, please fix it",
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-06T00:00:00Z",
};

const MONITOR = "datadog:monitor:42";

const alert = (id: string, signal: Signal): Trigger => ({
    id,
    source: "datadog",
    threads: [MONITOR],
    actor: { source: "datadog", id: "", human: false, name: "Datadog" },
    scope: { row: "monitors", observed: true },
    text: `[${signal}] checkout p99\nbody`,
    channels: [],
    signal,
    at: "2026-11-06T00:10:00Z",
});

const accept = Assessment.Accept({
    title: "Checkout",
    scope: "Fix checkout latency",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

const fixed = {
    state: "ready" as const,
    text: "Restarted the api.",
    verify: { thread: MONITOR, minutes: 30 },
};

const harness = Effect.gen(function* () {
    const delivered = yield* Ref.make<ReadonlyArray<string>>([]);

    const { engine, store, timers, sent, fire } = yield* engineHarness(
        policy,
        accept,
        {
            executor: {
                deliver: (_ticket, inputs) =>
                    Ref.update(delivered, (all) => [
                        ...all,
                        ...inputs.map((input) => input.id),
                    ]),
            },
        }
    );

    const texts = Ref.get(sent).pipe(
        Effect.map((all) => all.map((out) => out.text))
    );

    // Accept the Ticket, mark its Assignment running, and report the fix.
    const fix = Effect.gen(function* () {
        yield* engine.receive(message);
        yield* engine.assignmentStarted("k-m1", "k-m1:a0");
        yield* engine.inputsDelivered("k-m1", "k-m1:a0", ["m1"]);
        // The Report comes after the delivery, so the delivery does not supersede it.
        yield* TestClock.adjust("1 second");
        yield* engine.report("k-m1", fixed);
    });

    return { engine, store, timers, texts, delivered, fire, fix };
});

describe("verifying", () => {
    it.effect(
        "keeps a fixed Ticket open, and ends it when the monitor recovers",
        () =>
            Effect.gen(function* () {
                const { engine, store, texts, fix } = yield* harness;

                yield* fix;

                const waiting = yield* store.ticket("k-m1");

                expect(waiting?.ended).toBeUndefined();
                expect(waiting?.verifying?.thread).toBe(MONITOR);
                expect(waiting?.threads).toContain(MONITOR);
                expect(waitingOf(waiting!).on).toBe("event");
                expect((yield* texts).at(-1)).toContain(
                    "I wait up to 30 minutes for datadog:monitor:42"
                );

                // The recovery takes no Eval: it ends the wait.
                expect(yield* engine.admit(alert("a1", "recovered"))).toBe(
                    "followup"
                );

                const ended = yield* store.ticket("k-m1");

                expect(ended?.ended?.outcome).toBe("completed");
                expect(ended?.verifying).toBeUndefined();
                expect(ended?.assignments?.at(-1)?.endedReason).toBe(
                    "confirmed by a1"
                );
                expect((yield* texts).at(-1)).toBe(
                    "Confirmed: [recovered] checkout p99"
                );
            })
    );

    it.effect(
        "gives a failing event back to the same Assignment, and keeps the Ticket open",
        () =>
            Effect.gen(function* () {
                const { engine, store, delivered, fix } = yield* harness;

                yield* fix;
                expect(yield* engine.admit(alert("a1", "failing"))).toBe(
                    "followup"
                );

                const ticket = yield* store.ticket("k-m1");

                expect(ticket?.ended).toBeUndefined();
                expect(ticket?.verifying).toBeUndefined();
                expect(ticket?.assignments?.map((entry) => entry.id)).toEqual([
                    "k-m1:a0",
                ]);
                expect(yield* Ref.get(delivered)).toContain("a1");

                // The wait is over: a later recovery is only context, and ends nothing.
                yield* engine.admit(alert("a2", "recovered"));
                expect((yield* store.ticket("k-m1"))?.ended).toBeUndefined();
            })
    );

    it.effect(
        "asks a person one time when nothing confirms the result in time",
        () =>
            Effect.gen(function* () {
                const { engine, store, timers, texts, fire, fix } =
                    yield* harness;

                yield* fix;

                const before = (yield* texts).length;

                const [deadline] = (yield* timers.due(
                    Number.MAX_SAFE_INTEGER
                )).filter((timer) => timer.id === "verify:k-m1");

                yield* fire();

                // A crash before the timer was removed fires it again: the person is still asked one time.
                if (deadline !== undefined) yield* timers.schedule(deadline);
                yield* fire();

                const after = yield* texts;

                expect(after.length).toBe(before + 1);
                expect(after.at(-1)).toContain("did not confirm the result");

                const asked = yield* store.ticket("k-m1");

                expect(waitingOf(asked!)).toEqual({
                    on: "person",
                    action: "confirm the result",
                });

                // A late recovery still closes the work.
                yield* engine.admit(alert("a1", "recovered"));
                expect((yield* store.ticket("k-m1"))?.ended?.outcome).toBe(
                    "completed"
                );
            })
    );

    it.effect(
        "ends the wait at the next Report, and cancels its deadline",
        () =>
            Effect.gen(function* () {
                const { engine, store, texts, fire, fix } = yield* harness;

                yield* fix;
                yield* engine.report("k-m1", {
                    state: "blocked",
                    text: "The restart did not help. Can I roll back?",
                });

                expect(
                    (yield* store.ticket("k-m1"))?.verifying
                ).toBeUndefined();

                const before = (yield* texts).length;

                yield* fire();
                expect((yield* texts).length).toBe(before);
            })
    );

    it.effect("ends a ready Report without verify at once, as before", () =>
        Effect.gen(function* () {
            const { engine, store } = yield* harness;

            yield* engine.receive(message);
            yield* engine.report("k-m1", { state: "ready", text: "Done." });

            expect((yield* store.ticket("k-m1"))?.ended?.outcome).toBe(
                "completed"
            );
        })
    );
});

describe("signals of Sources", () => {
    it("reads Datadog transitions", () => {
        expect(transitionSignal("Recovered")).toBe("recovered");
        expect(transitionSignal("Re-Triggered")).toBe("failing");
        expect(transitionSignal("Warn")).toBeUndefined();
    });

    it("reads a webhook signal through its template", () => {
        const settings: WebhookSettings = {
            secret: "s",
            thread: "{job}",
            text: "{job}",
            signal: {
                value: "{build.status}",
                recovered: ["SUCCESS"],
                failing: ["FAILURE"],
            },
        };

        expect(signalOf(settings, { build: { status: "SUCCESS" } })).toBe(
            "recovered"
        );
        expect(signalOf(settings, { build: { status: "FAILURE" } })).toBe(
            "failing"
        );
        expect(
            signalOf(settings, { build: { status: "ABORTED" } })
        ).toBeUndefined();
    });
});
