// Tests of the Eval's judgement: what the Policy lets an assessment become, and when an attach or a stop may apply.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import type { Admitted } from "../src/core/batch.ts";
import type { Mandate } from "../src/core/models/mandate.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { AcceptMode, PolicyConfig } from "../src/core/policy/config.ts";
import {
    attachRefusal,
    judge,
    Judgement,
    stopRefusal,
} from "../src/core/policy/judge.ts";
import { Assessment } from "../src/core/ports.ts";
import { engineHarness } from "./support/harness.ts";

const policy = (mode: AcceptMode): PolicyConfig => ({
    mode,
    rules: [
        { id: "ci", name: "CI", enabled: true, instruction: "Triage CI." },
        { id: "old", name: "Old", enabled: false, instruction: "Off." },
    ],
    sources: {
        teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
        github: {
            allowed: [],
            bots: [],
            admission: { ci: { unlistedUnaddressed: "inferred" } },
        },
    },
    tools: [],
});

const person: Trigger = {
    id: "m1",
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "please restart the api job",
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-07T00:00:00Z",
};

const { addressed: _none, ...unaddressed } = person;

const event: Trigger = {
    ...unaddressed,
    id: "run1",
    source: "github",
    threads: ["github:workflow"],
    actor: { source: "github", id: "", human: false },
    scope: { row: "ci", observed: true },
    text: "[failure] CI on main",
};

const explicit: Admitted = {
    trigger: person,
    strength: "explicit",
    basis: { via: "addressed", source: "teams", row: "ops" },
};

const inferred: Admitted = {
    trigger: event,
    strength: "inferred",
    basis: {
        via: "admission",
        source: "github",
        row: "ci",
        cell: "unlistedUnaddressed",
    },
};

const accept = (rules: ReadonlyArray<string>) =>
    Assessment.Accept({
        title: "Restart",
        scope: "Restart the api job",
        rules,
        acknowledgement: "Restarting it.",
        reason: "asked",
        evidence: "please restart the api job",
    });

/** The kind of a judgement, for a table row. */
const kind = (judged: Judgement): string =>
    Judgement.$match(judged, {
        Open: () => "Open",
        Attach: () => "Attach",
        Stop: () => "Stop",
        Ignore: () => "Ignore",
        Reply: () => "Reply",
    });

describe("judgement", () => {
    it("opens an explicit request in every mode, with the person's words and no rules", () => {
        for (const mode of ["off", "observe", "auto"] as const) {
            const judged = judge(accept(["ci"]), explicit, policy(mode));

            expect(kind(judged)).toBe("Open");
            expect(judged).toMatchObject({
                acknowledgement: "Restarting it.",
                mandate: {
                    strength: "explicit",
                    rules: [],
                    evidence: "please restart the api job",
                },
            });
        }
    });

    it("opens an inferred candidate only in auto mode on enabled rules; observe counts it as wouldAccept", () => {
        const table: ReadonlyArray<
            readonly [AcceptMode, ReadonlyArray<string>, string, boolean]
        > = [
            ["off", ["ci"], "Ignore", false],
            ["observe", ["ci"], "Ignore", true],
            ["auto", ["ci"], "Open", false],
            ["observe", ["old"], "Ignore", false],
            ["auto", ["old"], "Ignore", false],
            ["observe", [], "Ignore", false],
            ["auto", [], "Ignore", false],
        ];

        for (const [mode, rules, tag, wouldAccept] of table) {
            const judged = judge(accept(rules), inferred, policy(mode));

            expect([mode, rules, kind(judged)]).toEqual([mode, rules, tag]);

            if (Judgement.$is("Ignore")(judged))
                expect([mode, rules, judged.wouldAccept]).toEqual([
                    mode,
                    rules,
                    wouldAccept,
                ]);
        }

        // An inferred Mandate keeps its rules, and nothing that only a person's request has.
        const opened = judge(accept(["ci"]), inferred, policy("auto"));

        expect(kind(opened)).toBe("Open");
        expect(opened).toMatchObject({
            acknowledgement: "",
            mandate: { strength: "inferred", rules: ["ci"] },
        });
        expect(
            "evidence" in (Judgement.$is("Open")(opened) ? opened.mandate : {})
        ).toBe(false);
    });

    it("refuses an inferred accept under a rule the event's filters did not let it match", () => {
        const narrowed: Admitted = { ...inferred, rules: ["ci"] };

        expect(kind(judge(accept(["ci"]), narrowed, policy("auto")))).toBe(
            "Open"
        );
        expect(
            judge(
                accept(["old"]),
                { ...inferred, rules: ["ci"] },
                policy("auto")
            )
        ).toMatchObject({
            reason: "the event does not match the rule old (when)",
        });
        // No filters: the model's match stands, as before.
        expect(kind(judge(accept(["ci"]), inferred, policy("auto")))).toBe(
            "Open"
        );
    });

    it("replies only to an explicit request, and never counts a model's ignore as wouldAccept", () => {
        const chat = Assessment.Chat({ reason: "greeting", reply: " Hi! " });

        expect(kind(judge(chat, explicit, policy("observe")))).toBe("Reply");
        expect(judge(chat, explicit, policy("observe"))).toMatchObject({
            text: "Hi!",
        });
        expect(kind(judge(chat, inferred, policy("observe")))).toBe("Ignore");
        expect(judge(chat, inferred, policy("observe"))).toMatchObject({
            wouldAccept: false,
        });
        expect(
            kind(
                judge(
                    Assessment.Ignore({ reason: "noise" }),
                    inferred,
                    policy("observe")
                )
            )
        ).toBe("Ignore");
        expect(
            judge(
                Assessment.Ignore({ reason: "noise" }),
                inferred,
                policy("observe")
            )
        ).toMatchObject({ wouldAccept: false });
        expect(
            kind(
                judge(
                    Assessment.Attach({ ticketId: "k1", reason: "same" }),
                    inferred,
                    policy("off")
                )
            )
        ).toBe("Attach");
        expect(
            judge(
                Assessment.Attach({ ticketId: "k1", reason: "same" }),
                inferred,
                policy("off")
            )
        ).toMatchObject({ ticketId: "k1" });
    });
});

const mandate = (strength: "explicit" | "inferred"): Mandate =>
    strength === "explicit"
        ? {
              policyVersion: "p",
              strength,
              actor: person.actor,
              basis: explicit.basis,
              rules: [],
              scope: "s",
          }
        : {
              policyVersion: "p",
              strength,
              actor: event.actor,
              basis: inferred.basis,
              rules: ["ci"],
              scope: "s",
          };

const ticket = (
    strength: "explicit" | "inferred",
    ended?: "person" | "executor"
): Ticket => {
    const open: Ticket = {
        id: "k1",
        title: "t",
        originTriggerId: "m0",
        mandate: mandate(strength),
        threads: ["teams:c1"],
        channels: [],
        reports: [],
    };

    if (ended === undefined) return open;

    return {
        ...open,
        ended: {
            by: ended,
            outcome: ended === "person" ? "stopped" : "completed",
            at: "t",
        },
    };
};

const facts = { handedBack: false, listening: true };

describe("attach and stop checks", () => {
    it("refuses a missing, stopped or handed-back target, and lets an open one take the batch", () => {
        expect(attachRefusal(undefined, explicit, facts, policy("auto"))).toBe(
            "no such Ticket"
        );
        expect(
            attachRefusal(
                ticket("explicit", "person"),
                explicit,
                facts,
                policy("auto")
            )
        ).toBe("a person stopped the Ticket");
        expect(
            attachRefusal(
                ticket("explicit"),
                explicit,
                { ...facts, handedBack: true },
                policy("auto")
            )
        ).toBe("the Ticket handed the message back");

        for (const mode of ["off", "observe", "auto"] as const)
            expect(
                attachRefusal(ticket("explicit"), inferred, facts, policy(mode))
            ).toBeUndefined();
    });

    it("reopens an ended Ticket only while its Mandate holds, and from an event only where an inferred accept would be made", () => {
        const ended = ticket("explicit", "executor");

        expect(
            attachRefusal(ended, explicit, facts, policy("observe"))
        ).toBeUndefined();
        expect(
            attachRefusal(
                ended,
                explicit,
                { ...facts, listening: false },
                policy("auto")
            )
        ).toBe("the Ticket's Mandate no longer holds");
        // An event cannot reopen a person's Ticket: its Mandate has no rules that an inferred accept could match.
        expect(attachRefusal(ended, inferred, facts, policy("auto"))).toBe(
            "an event cannot reopen this Ticket under the current Policy"
        );

        const endedInferred = ticket("inferred", "executor");

        expect(
            attachRefusal(endedInferred, inferred, facts, policy("auto"))
        ).toBeUndefined();
        expect(
            attachRefusal(endedInferred, inferred, facts, policy("observe"))
        ).toBe("the Ticket's Mandate no longer holds");
    });

    it("stops only an open Ticket, and only on a person's explicit request", () => {
        const open = ticket("explicit");

        expect(stopRefusal(person, "explicit", open)).toBeUndefined();
        expect(stopRefusal(event, "explicit", open)).toBe("stop_refused");
        expect(
            stopRefusal(person, "explicit", ticket("explicit", "executor"))
        ).toBe("stop_refused");
        expect(stopRefusal(person, "explicit", undefined)).toBe("stop_refused");
        // A person the Policy does not obey: the assessor's Stop gives the message no authority.
        expect(stopRefusal(person, "inferred", open)).toBe("stop_not_explicit");
    });
});

describe("judgement in the Engine", () => {
    it.effect(
        "does not let an event reopen a person's ended Ticket in observe mode",
        () =>
            Effect.gen(function* () {
                const { engine, store, assessment } = yield* engineHarness(
                    policy("observe"),
                    accept([])
                );

                yield* engine.receive(person);
                yield* engine.report("k-m1", { state: "ready", text: "done" });

                yield* Ref.set(
                    assessment,
                    Assessment.Attach({ ticketId: "k-m1", reason: "same work" })
                );

                expect(yield* engine.receive(event)).toBe("ignored");

                const ended = yield* store.ticket("k-m1");

                expect(ended?.ended?.outcome).toBe("completed");
                expect(ended?.assignments).toHaveLength(1);
                expect(
                    (yield* store.decisions("github:workflow")).map(
                        (decision) => decision.reason
                    )
                ).toEqual([
                    "attach refused: an event cannot reopen this Ticket under the current Policy (k-m1)",
                ]);
            })
    );
});
