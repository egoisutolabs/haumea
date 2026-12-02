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
    attachStanding,
    judge,
    openStanding,
    standingsOf,
    type Judgement,
    stopRefusal,
} from "../src/core/policy/judge.ts";
import { refusalSentence } from "../src/core/policy/reasons.ts";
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
const kind = (judged: Judgement): string => judged._tag;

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

            if (judged._tag === "Ignore")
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
            "evidence" in (opened._tag === "Open" ? opened.mandate : {})
        ).toBe(false);
    });

    it("gives an accept that the Policy turns into an ignore the Policy's own reason, and keeps the model's assessment apart", () => {
        const said = { outcome: "accept", reason: "asked" };

        const table: ReadonlyArray<
            readonly [AcceptMode, ReadonlyArray<string>, string]
        > = [
            [
                "auto",
                ["old"],
                "The assessor accepted this event under the rule old, which is not enabled in the Policy. haumea policy rule list shows the rules.",
            ],
            [
                "auto",
                [],
                "The assessor accepted this event and named none of the enabled rules (ci), so no rule permits the work. A Ticket that no person asked for opens only under a rule the assessor names.",
            ],
            ["observe", ["ci"], "mode_observe"],
            ["off", ["ci"], "mode_off"],
        ];

        for (const [mode, rules, reason] of table)
            expect([
                mode,
                rules,
                judge(accept(rules), inferred, policy(mode)),
            ]).toMatchObject([
                mode,
                rules,
                { _tag: "Ignore", reason, assessed: said },
            ]);

        // Each code has a sentence that names the place to change it; the model's reason is never the Decision's.
        // The code `no_enabled_rule` is for a Policy with no enabled rule at all, in every mode.
        const none = { ...policy("auto"), rules: [] };

        expect(judge(accept([]), inferred, none)).toMatchObject({
            _tag: "Ignore",
            reason: "no_enabled_rule",
            assessed: said,
        });
        // The sentence names the command first, the dashboard second, and never the config file.
        expect(refusalSentence("no_enabled_rule", event)).toBe(
            "No rule of the Policy is enabled, so haumea starts no work from an event by itself. Add a rule: haumea policy rule add <id> --when source=github, or enable one: haumea policy rule enable <id> (haumea policy rule list shows the rules). The dashboard's Policy page does the same."
        );
        expect(refusalSentence("mode_observe", undefined)).toContain(
            "haumea policy mode auto"
        );
        // A refusal by the rule filters keeps the model's assessment too.
        expect(
            judge(
                accept(["old"]),
                { ...inferred, rules: ["ci"] },
                policy("auto")
            )
        ).toMatchObject({ assessed: said });
        // The model's own ignore is no override: nothing to keep apart.
        expect(
            "assessed" in
                judge(
                    Assessment.Ignore({ reason: "noise" }),
                    inferred,
                    policy("auto")
                )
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

/** A follow-up of a person the Policy does not obey, which the Tickets of its Thread admitted. */
const stranger: Admitted = {
    trigger: {
        ...person,
        id: "m2",
        actor: { source: "teams", id: "bo", human: true },
    },
    strength: "inferred",
    basis: { via: "followup", source: "teams", row: "ops" },
    rules: [],
    refusedAlone: { reason: "not_allowed" },
};

describe("the standing of each Trigger of a batch", () => {
    it("gives the Ticket an accept opens the requests of people, and what nobody asked for as context", () => {
        const asked = mandate("explicit");

        expect(openStanding(explicit, asked)).toEqual({ _tag: "Request" });
        expect(openStanding(inferred, asked)).toEqual({ _tag: "Context" });
        // Whoever wrote beside it, a follow-up that may open no work alone is nothing to the new Ticket.
        expect(openStanding(stranger, asked)).toEqual({
            _tag: "Refused",
            reason: "not_allowed",
        });
        expect(
            openStanding(
                {
                    ...stranger,
                    refusedAlone: { reason: "no_rule_matches", detail: "why" },
                },
                asked
            )
        ).toEqual({
            _tag: "Refused",
            reason: "no_rule_matches",
            detail: "why",
        });
    });

    it("lets an event be a request of an inferred Ticket only under rules its own gate result offers", () => {
        const byRule = mandate("inferred");

        expect(openStanding(inferred, byRule)).toEqual({ _tag: "Request" });
        expect(openStanding({ ...inferred, rules: ["ci"] }, byRule)).toEqual({
            _tag: "Request",
        });
        // Its `when` filters leave the Mandate's rule out: it informs the work and is no request of it.
        expect(openStanding({ ...inferred, rules: ["other"] }, byRule)).toEqual(
            { _tag: "Context" }
        );
        // A run of a schedule is accepted only under its one rule.
        expect(
            openStanding(
                { ...inferred, trigger: { ...event, rule: "other" } },
                byRule
            )
        ).toEqual({ _tag: "Context" });
        expect(openStanding(stranger, byRule)._tag).toBe("Refused");
    });

    it("gives an attach target no request of a person the Policy does not obey, and an event only as context of a person's work", () => {
        const open = ticket("explicit");

        expect(attachStanding(explicit, explicit, open)).toEqual({
            _tag: "Request",
        });
        expect(attachStanding(inferred, explicit, open)).toEqual({
            _tag: "Context",
        });
        expect(attachStanding(inferred, inferred, open)).toEqual({
            _tag: "Context",
        });
        expect(attachStanding(stranger, explicit, open)).toEqual({
            _tag: "Refused",
            reason: "its sender is not on the allowed list, and no admission row admits the message",
        });

        // An ended Ticket: an event that reopens it alone is its request; beside a person's request it informs.
        const ended = ticket("explicit", "executor");

        expect(attachStanding(inferred, inferred, ended)._tag).toBe("Request");
        expect(attachStanding(inferred, explicit, ended)._tag).toBe("Context");
        expect(attachStanding(stranger, explicit, ended)._tag).toBe("Refused");

        // A Ticket nobody asked for takes an event as a request, and still nothing of the stranger.
        const byRule = ticket("inferred");

        expect(attachStanding(inferred, inferred, byRule)._tag).toBe("Request");
        expect(attachStanding(stranger, inferred, byRule)._tag).toBe("Refused");
        // A person whom an admission row admits, and whose message no rule matches, may still feed open work.
        expect(
            attachStanding(
                { ...stranger, refusedAlone: { reason: "no_rule_matches" } },
                inferred,
                byRule
            )._tag
        ).toBe("Request");
    });

    it("sorts a batch in its order, and keeps each refusal with its Trigger", () => {
        const sorted = standingsOf([stranger, inferred, explicit], (entry) =>
            openStanding(entry, mandate("explicit"))
        );

        expect(
            sorted.taken.map(({ entry, context }) => [
                entry.trigger.id,
                context,
            ])
        ).toEqual([
            ["run1", true],
            ["m1", false],
        ]);
        expect(sorted.refused).toEqual([
            { entry: stranger, reason: "not_allowed" },
        ]);
    });
});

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
