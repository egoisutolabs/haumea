// Tests of message ownership: the pure steps on a Disposition, then the rules as the Engine applies them.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import type { Decision } from "../src/core/models/decision.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import {
    mayTake,
    own,
    release,
    resolve,
} from "../src/core/ownership/disposition.ts";
import { settles } from "../src/core/ownership/rules.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment } from "../src/core/ports.ts";
import { engineHarness } from "./support/harness.ts";

const policy: PolicyConfig = {
    mode: "auto",
    rules: [{ id: "ci", name: "CI", enabled: true, instruction: "Triage CI." }],
    sources: {
        teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
        github: {
            allowed: [],
            bots: [],
            admission: { ci: { unlistedUnaddressed: "inferred" } },
        },
    },
    tools: [],
};

const message = (id: string, patch: Partial<Trigger> = {}): Trigger => ({
    id,
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "please fix checkout",
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-07T00:00:00Z",
    ...patch,
});

const accept = Assessment.Accept({
    title: "Fix checkout",
    scope: "fix checkout",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

const decision = (kind: Decision["kind"]): Decision => ({
    id: "d1",
    threadKey: "teams:c1",
    triggerId: "m1",
    kind,
    reason: "r",
    policyVersion: "p",
    at: "2026-11-07T00:00:00Z",
});

describe("message ownership", () => {
    it("owns, hands back one time, and goes to Eval only from its last owner", () => {
        const shared = own(undefined, "m1", ["k-a", "k-b"]);

        expect(own(shared, "m1", ["k-a"]).owners).toEqual(["k-a", "k-b"]);

        const first = release(shared, "k-a", "not mine", false);

        expect(first?.toEval).toBe(false);
        expect(first?.disposition.owners).toEqual(["k-b"]);
        expect(
            release(first?.disposition, "k-a", "again", false)
        ).toBeUndefined();
        expect(mayTake(first?.disposition, "k-a")).toBe(false);
        expect(mayTake(first?.disposition, "k-b")).toBe(true);

        const last = release(first?.disposition, "k-b", "not mine", false);

        expect(last?.toEval).toBe(true);
        expect(release(first?.disposition, "k-b", "x", true)?.toEval).toBe(
            false
        );
    });

    it("resolves only for an owner, and keeps the owner", () => {
        const owned = own(undefined, "m1", ["k-a"]);
        const resolved = resolve(owned, "k-a", "completed", "t");

        expect(resolved?.owners).toEqual(["k-a"]);
        expect(resolved?.resolved).toEqual([
            { ticketId: "k-a", outcome: "completed", at: "t" },
        ]);
        expect(resolve(owned, "k-x", "completed", "t")).toBeUndefined();
    });

    it("settles a message only by a stop", () => {
        expect(settles(decision("stop"))).toBe(true);

        const routed: ReadonlyArray<Decision["kind"]> = [
            "accept",
            "attach",
            "ignore",
        ];

        expect(routed.map((kind) => settles(decision(kind)))).toEqual([
            false,
            false,
            false,
        ]);
        expect(settles(undefined)).toBe(false);
    });
});

describe("message ownership in the Engine", () => {
    it.effect(
        "does not resume an ended Ticket on a message that does not address the agent",
        () =>
            Effect.gen(function* () {
                const { engine, store, assessed } = yield* engineHarness(
                    policy,
                    accept
                );

                yield* engine.receive(message("m1"));
                yield* engine.report("k-m1", { state: "ready", text: "done" });

                const { addressed: _none, ...note } = message("m2", {
                    text: "note to self",
                });

                yield* engine.receive(note);

                const ticket = yield* store.ticket("k-m1");

                expect(ticket?.ended?.outcome).toBe("completed");
                expect(ticket?.assignments).toHaveLength(1);
                // The gate refuses it before any assessment: the row does not observe unaddressed messages.
                expect(
                    (yield* Ref.get(assessed)).map((card) => card.trigger.id)
                ).toEqual(["m1"]);
            })
    );

    it.effect(
        "sends a person's message after the Ticket ended to Eval, whose attach reopens it",
        () =>
            Effect.gen(function* () {
                const { engine, store, assessment, assessed } =
                    yield* engineHarness(policy, accept);

                yield* engine.receive(message("m1"));
                yield* engine.report("k-m1", { state: "ready", text: "done" });
                yield* Ref.set(
                    assessment,
                    Assessment.Attach({ ticketId: "k-m1", reason: "same work" })
                );

                expect(
                    yield* engine.receive(
                        message("m2", { text: "one more thing" })
                    )
                ).toBe("attached");
                expect(
                    (yield* Ref.get(assessed)).map((card) => card.trigger.id)
                ).toEqual(["m1", "m2"]);

                const ticket = yield* store.ticket("k-m1");

                expect(ticket?.ended).toBeUndefined();
                expect(ticket?.assignments).toHaveLength(2);
                expect((yield* store.thread("teams:c1"))?.members).toEqual({
                    "k-m1": "participant",
                });
            })
    );

    it.effect(
        "owns an event that reaches an open Ticket, so a hand-back sends it to Eval",
        () =>
            Effect.gen(function* () {
                const { engine, store, assessed } = yield* engineHarness(
                    policy,
                    accept
                );

                yield* engine.receive(message("m1"));

                const run = message("run1", {
                    source: "github",
                    actor: { source: "github", id: "", human: false },
                    scope: { row: "ci", observed: true },
                    text: "CI failed",
                });

                yield* engine.receive(run);
                expect((yield* store.disposition("run1"))?.owners).toEqual([
                    "k-m1",
                ]);

                expect(
                    yield* engine.handback("k-m1", "run1", "another failure")
                ).toBe(true);

                yield* Ref.get(assessed).pipe(
                    Effect.repeat({
                        until: (all) =>
                            all.some((card) => card.trigger.id === "run1"),
                    })
                );
            })
    );

    it.effect("keeps the message that opened a Ticket with it", () =>
        Effect.gen(function* () {
            const { engine, store } = yield* engineHarness(policy, accept);

            yield* engine.receive(message("m1"));

            expect(yield* engine.handback("k-m1", "m1", "not mine")).toBe(
                false
            );
            expect((yield* store.disposition("m1"))?.owners).toEqual(["k-m1"]);

            yield* engine.stop("k-m1", "stopped");

            expect(
                (yield* store.disposition("m1"))?.resolved?.[0]?.outcome
            ).toBe("stopped");
        })
    );

    it.effect(
        "sends an attached message to Eval again when its Ticket ends before reading it",
        () =>
            Effect.gen(function* () {
                const { engine, store, assessment, assessed } =
                    yield* engineHarness(policy, accept);

                yield* engine.receive(message("m1"));
                yield* Ref.set(
                    assessment,
                    Assessment.Attach({ ticketId: "k-m1", reason: "same work" })
                );
                expect(
                    yield* engine.receive(
                        message("m2", {
                            threads: ["teams:c2"],
                            channels: [{ source: "teams", address: "c2" }],
                        })
                    )
                ).toBe("attached");

                yield* Ref.set(
                    assessment,
                    Assessment.Ignore({ reason: "later" })
                );
                yield* engine.stop("k-m1", "stopped");

                const seen = yield* Ref.get(assessed).pipe(
                    Effect.repeat({
                        until: (all) =>
                            all.filter((card) => card.trigger.id === "m2")
                                .length >= 2,
                    })
                );

                expect(
                    seen.filter((card) => card.trigger.id === "m2")
                ).toHaveLength(2);
                expect(
                    (yield* store.disposition("m2"))?.handedBack.map(
                        (entry) => entry.ticketId
                    )
                ).toEqual(["k-m1"]);
            })
    );
});
