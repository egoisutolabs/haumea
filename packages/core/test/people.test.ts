// Tests of what a person does outside a conversation (dsh `EngineForPeople`): retry, status, note, reevaluate,
// unsubscribe, dismiss, policy change. None of them grants authority.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import { RETRY_NOTE } from "../src/core/lifecycle/restart.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment } from "../src/core/ports.ts";
import { engineHarness } from "./support/harness.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: {
        teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
    },
    tools: [],
};

const message = (id: string, thread = "teams:c1"): Trigger => ({
    id,
    source: "teams",
    threads: [thread],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "is checkout ok?",
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-09T00:00:00Z",
});

const accept = Assessment.Accept({
    title: "Checkout",
    scope: "Check it",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

const opened = Effect.gen(function* () {
    const harness = yield* engineHarness(policy, accept);

    yield* harness.engine.receive(message("m1"));

    return harness;
});

describe("a person's actions", () => {
    it.effect(
        "retries a blocked Ticket under its Mandate with a note, and refuses one that is not blocked or failed",
        () =>
            Effect.gen(function* () {
                const { engine, raw, store, started } = yield* opened;

                expect(yield* raw.retry("k-m1")).toBe(false);

                yield* engine.report("k-m1", {
                    state: "blocked",
                    text: "Which service?",
                });

                expect(yield* raw.retry("k-m1")).toBe(true);

                const ticket = yield* store.ticket("k-m1");

                expect(
                    ticket?.assignments?.map((entry) => [
                        entry.id,
                        entry.state,
                        entry.endedReason,
                    ])
                ).toEqual([
                    ["k-m1:a0", "ended", "retried"],
                    ["k-m1:a1", "pending", undefined],
                ]);
                expect(ticket?.inputs?.at(-1)?.text).toBe(RETRY_NOTE);
                expect(ticket?.mandate.strength).toBe("explicit");
                expect(yield* Ref.get(started)).toEqual(["k-m1", "k-m1"]);
            })
    );

    it.effect(
        "asks a waiting worker for its status, notes a fact on an open Ticket, and neither on an ended one",
        () =>
            Effect.gen(function* () {
                const { engine, raw, store } = yield* opened;

                expect(yield* raw.requestStatus("k-m1")).toBe(false);

                yield* engine.report("k-m1", {
                    state: "waiting",
                    text: "idle",
                });

                expect(yield* raw.requestStatus("k-m1")).toBe(true);
                expect(
                    yield* raw.note("k-m1", "the deploy was rolled back")
                ).toBe(true);

                const notes = (yield* store.ticket("k-m1"))?.inputs
                    ?.filter((input) => input.kind === "note")
                    .map((input) => input.text ?? "");

                expect(notes?.[0]).toContain("status of this Ticket");
                expect(notes?.[1]).toBe(
                    "A person notes: the deploy was rolled back"
                );

                yield* engine.report("k-m1", { state: "ready", text: "fine" });

                expect(yield* raw.note("k-m1", "late")).toBe(false);
                expect(yield* raw.requestStatus("k-m1")).toBe(false);
            })
    );

    it.effect(
        "sends a stored Trigger to a fresh Eval, and takes every Ticket off a Thread",
        () =>
            Effect.gen(function* () {
                const { engine, raw, store, assessed, assessment } =
                    yield* opened;

                // A message the Eval ignored goes to a fresh Eval; a Ticket's accepted message does not assess again.
                yield* Ref.set(
                    assessment,
                    Assessment.Ignore({ reason: "noise" })
                );
                expect(yield* engine.receive(message("m2", "teams:c9"))).toBe(
                    "ignored"
                );
                yield* Ref.set(assessment, accept);

                expect(yield* raw.reevaluate("nope")).toBe(false);
                expect(yield* raw.reevaluate("m2")).toBe(true);
                yield* raw.drain("teams:c9");
                expect((yield* Ref.get(assessed)).length).toBe(3);
                expect((yield* store.decisions("teams:c9"))[0]?.kind).toBe(
                    "accept"
                );

                expect(yield* raw.follow("k-m1", "teams:c2")).toBe(true);
                expect(
                    yield* raw.bindThread("k-m1", "gh:acme/api#1", true)
                ).toBe(true);
                expect(yield* raw.unsubscribe("gh:acme/api#1")).toBe(true);
                expect(yield* raw.unsubscribe("gh:acme/api#1")).toBe(false);

                const ticket = yield* store.ticket("k-m1");

                expect(ticket?.threads).toEqual(["teams:c1", "teams:c2"]);
                expect(ticket?.follows).toEqual([]);
                // A person takes it off the Thread it opened on too (dsh): its messages there reach it no more.
                expect(yield* raw.unsubscribe("teams:c1")).toBe(true);
                expect((yield* store.ticket("k-m1"))?.threads).toEqual([
                    "teams:c2",
                ]);
                expect((yield* store.thread("teams:c1"))?.members).toEqual({});
            })
    );

    it.effect(
        "dismisses only an unavailable Decision, and notes a Policy change on Tickets of another version",
        () =>
            Effect.gen(function* () {
                const { raw, store } = yield* opened;

                const accepted = (yield* store.decisions("teams:c1"))[0];

                expect(accepted?.kind).toBe("accept");
                expect(yield* raw.dismiss(accepted?.id ?? "")).toBe(false);

                yield* store.saveDecision({
                    ...accepted!,
                    id: "d-m9",
                    triggerId: "m9",
                    kind: "unavailable",
                });
                yield* store.saveTrigger(message("m9"));

                expect(yield* raw.dismiss("d-m9")).toBe(true);
                expect(
                    (yield* store.decisions("teams:c1")).find(
                        (entry) => entry.id === "d-m9"
                    )?.dismissed
                ).toBe(true);

                yield* raw.policyChanged("p-old", "p-new");

                expect(
                    (yield* store.ticket("k-m1"))?.inputs?.at(-1)?.text
                ).toContain("The Policy changed (p-old → p-new)");
            })
    );
});
