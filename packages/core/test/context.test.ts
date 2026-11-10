// Tests of context-only follows: messages that inform a Ticket without giving it a request.
import { describe, expect, it } from "@effect/vitest";
import { engineHarness } from "./support/harness.ts";
import { Effect, Ref } from "effect";
import type { TicketInput } from "../src/core/models/ticket.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment } from "../src/core/ports.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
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

const message = (
    id: string,
    thread: string,
    text: string,
    addressed: boolean
): Trigger => {
    const base: Trigger = {
        id,
        source: "teams",
        threads: [thread],
        actor: { source: "teams", id: "alice", human: true, name: "Alice" },
        scope: { row: "ops", observed: true },
        text,
        channels: [{ source: "teams", address: thread }],
        at: "2026-11-06T00:00:00Z",
    };

    return addressed ? { ...base, addressed: "mention" } : base;
};

const alert = (id: string, monitor: string): Trigger => ({
    id,
    source: "datadog",
    threads: [`datadog:monitor:${monitor}`],
    actor: { source: "datadog", id: "", human: false, name: "Datadog" },
    scope: { row: "monitors", observed: true },
    text: "[Triggered] High 5xx",
    channels: [],
    at: "2026-11-06T00:00:00Z",
});

const accept = Assessment.Accept({
    title: "Work",
    scope: "Do it",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

const ignore = Assessment.Ignore({
    reason: "context only",
});

/** The Engine (`engineHarness`) with an assessor that accepts the first card and ignores the rest. */
const harness = Effect.gen(function* () {
    const delivered = yield* Ref.make<
        ReadonlyArray<{ ticket: string; input: TicketInput }>
    >([]);

    const started = yield* Ref.make<ReadonlyArray<string>>([]);

    const { engine, store, assessed, assessment, fire, sent } =
        yield* engineHarness(policy, accept, {
            executor: {
                start: (ticket) =>
                    Ref.update(started, (all) => [...all, ticket.id]),
                deliver: (ticket, inputs) =>
                    Ref.update(delivered, (all) => [
                        ...all,
                        ...inputs.map((input) => ({
                            ticket: ticket.id,
                            input,
                        })),
                    ]),
            },
        });

    // Open Ticket k-m1 on teams:c1, and let it follow teams:c2 for context.
    yield* engine.receive(message("m1", "teams:c1", "is checkout ok?", true));
    yield* Ref.set(assessment, ignore);

    expect(yield* engine.follow("k-m1", "teams:c2")).toBe(true);

    return {
        engine,
        store,
        candidates: assessed,
        delivered,
        started,
        fire,
        sent,
    };
});

describe("context-only follows", () => {
    it.effect(
        "gives a followed Thread's message to the Ticket as context, with no ownership and no follow-up",
        () =>
            Effect.gen(function* () {
                const { engine, store, candidates, delivered } = yield* harness;

                // An allowed person writes on the followed Thread, without addressing the agent.
                expect(
                    yield* engine.receive(
                        message(
                            "m2",
                            "teams:c2",
                            "deploy 4521 is rolling out",
                            false
                        )
                    )
                ).toBe("ignored");

                expect(
                    (yield* Ref.get(delivered)).map((entry) => ({
                        ticket: entry.ticket,
                        id: entry.input.id,
                        context: entry.input.context,
                    }))
                ).toEqual([{ ticket: "k-m1", id: "m2", context: true }]);
                expect(yield* store.disposition("m2")).toBeUndefined();

                // The Eval sees no Ticket on teams:c2: the message is inferred, not an explicit follow-up.
                const card = (yield* Ref.get(candidates))[1];

                expect(card?.strength).toBe("inferred");
                expect(card?.tickets).toEqual([]);
            })
    );

    it.effect("never resumes an ended Ticket from a followed Thread", () =>
        Effect.gen(function* () {
            const { engine, started, delivered } = yield* harness;

            // A context follow does not keep a ready Ticket open (dsh): it ends, and leaves the Thread.
            yield* engine.report("k-m1", {
                state: "ready",
                text: "Checkout is fine.",
            });
            yield* engine.receive(message("m3", "teams:c2", "and now?", false));

            expect(yield* Ref.get(started)).toEqual(["k-m1"]);
            expect(yield* Ref.get(delivered)).toEqual([]);
        })
    );

    it.effect(
        "gives an alert on a followed monitor Thread to the Ticket, and still sends the alert to Eval",
        () =>
            Effect.gen(function* () {
                const { engine, candidates, delivered } = yield* harness;

                expect(yield* engine.follow("k-m1", "datadog:monitor:42")).toBe(
                    true
                );

                yield* engine.receive(alert("a1", "42"));

                expect(
                    (yield* Ref.get(delivered)).map((entry) => [
                        entry.ticket,
                        entry.input.context,
                    ])
                ).toEqual([["k-m1", true]]);
                expect(
                    (yield* Ref.get(candidates)).map(
                        (candidate) => candidate.trigger.id
                    )
                ).toEqual(["m1", "a1"]);
            })
    );

    it.effect(
        "refuses to follow for an ended Ticket, or a Thread the Ticket has, and drops a follow on request",
        () =>
            Effect.gen(function* () {
                const { engine, store } = yield* harness;

                expect(yield* engine.follow("k-m1", "teams:c1")).toBe(false);
                expect(yield* engine.follow("k-m1", "teams:c2")).toBe(false);
                expect(
                    yield* engine.unrelated("k-m1", "teams:c2", "done with it")
                ).toBe(true);
                expect((yield* store.thread("teams:c2"))?.members).toEqual({});

                yield* engine.report("k-m1", { state: "ready", text: "done" });

                expect(yield* engine.follow("k-m1", "teams:c3")).toBe(false);
            })
    );
});
