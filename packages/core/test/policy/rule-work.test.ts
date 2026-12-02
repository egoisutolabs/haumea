// Work that a rule starts with no person: an event of a listed machine sender, in `auto`, under an enabled rule whose
// `when` matches, ends as a Ticket; and an event that starts none says which of the three causes it was.
import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Ref } from "effect";
import type { Trigger } from "../../src/core/models/trigger.ts";
import type { PolicyConfig, Rule } from "../../src/core/policy/config.ts";
import { gate, mismatchesText } from "../../src/core/policy/gate.ts";
import {
    OVERRIDE_CODES,
    REFUSAL_CODES,
    refusalSentence,
} from "../../src/core/policy/reasons.ts";
import { sampleCheck } from "../../src/core/policy/sample.ts";
import { Assessment, type Store } from "../../src/core/ports.ts";
import { MemoryStore } from "../../src/store/memory.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { engineHarness } from "../support/harness.ts";

const rule: Rule = {
    id: "failed-build",
    name: "Failed build triage",
    enabled: true,
    when: { source: "ci" },
    instruction: "A build failed. Find the probable cause.",
};

const policy: PolicyConfig = {
    mode: "auto",
    rules: [rule],
    sources: {
        ci: {
            allowed: [],
            bots: [{ id: "jenkins", name: "The build server" }],
            admission: {},
        },
    },
    tools: [],
};

const observing: PolicyConfig = { ...policy, mode: "observe" };

/** A webhook's event: a machine sender, no person, nothing addressed. */
const event = (id: string, patch: Partial<Trigger> = {}): Trigger => ({
    id,
    source: "ci",
    threads: ["ci:build-main"],
    actor: { source: "ci", id: "jenkins", human: false },
    scope: { row: "events", observed: true },
    text: "Build 42 of main failed: no space left on device.",
    channels: [],
    at: "2026-12-01T00:00:00Z",
    ...patch,
});

/** An accept as an assessor gives it. The drill model of docs/013 section 14 names no rule. */
const accept = (rules: ReadonlyArray<string>) =>
    Assessment.Accept({
        title: "Build 42 failed",
        scope: "Triage the failed build",
        rules,
        acknowledgement: "",
        reason: "The rule table accepts every message.",
    });

const STORES: ReadonlyArray<
    readonly [string, () => Layer.Layer<Store, unknown>]
> = [
    ["memory", () => MemoryStore],
    ["SQLite", () => sqliteAt(":memory:")],
];

const decisionsOf = (
    store: Store["Service"],
    key = "ci:build-main"
): Effect.Effect<ReadonlyArray<unknown>, unknown> =>
    Effect.map(store.decisions(key), (all) =>
        all.map(({ kind, reason, detail }) =>
            detail === undefined ? { kind, reason } : { kind, reason, detail }
        )
    );

for (const [name, storage] of STORES)
    describe(`work a rule starts without a person (${name})`, () => {
        it.effect(
            "opens a Ticket for an event of a listed machine sender that an enabled rule matches in auto",
            () =>
                Effect.gen(function* () {
                    const { engine, store, started } = yield* engineHarness(
                        policy,
                        accept(["failed-build"]),
                        { storage: storage() }
                    );

                    expect(yield* engine.receive(event("e1"))).toBe("accepted");

                    const tickets = yield* store.tickets;

                    expect(tickets).toHaveLength(1);
                    expect(tickets[0]?.mandate).toMatchObject({
                        strength: "inferred",
                        rules: ["failed-build"],
                        basis: { via: "bot", source: "ci" },
                    });
                    expect(yield* Ref.get(started)).toEqual([tickets[0]?.id]);
                    expect(yield* decisionsOf(store)).toEqual([
                        { kind: "accept", reason: expect.any(String) },
                    ]);
                })
        );

        it.effect(
            "opens the Ticket under the one rule the event matches when the assessor accepts and names no rule",
            () =>
                Effect.gen(function* () {
                    const { engine, store } = yield* engineHarness(
                        policy,
                        accept([]),
                        { storage: storage() }
                    );

                    expect(yield* engine.receive(event("e1"))).toBe("accepted");
                    expect(
                        (yield* store.tickets).map(
                            (ticket) => ticket.mandate.rules
                        )
                    ).toEqual([["failed-build"]]);
                })
        );

        it.effect(
            "says which cause it was when an event starts no work: no rule enabled, none matches, or the mode",
            () =>
                Effect.gen(function* () {
                    const {
                        engine,
                        store,
                        policy: current,
                    } = yield* engineHarness(policy, accept([]), {
                        storage: storage(),
                    });

                    // Rules are enabled, and the `when` of each leaves the event out: the first condition that fails.
                    yield* Ref.set(current, {
                        ...policy,
                        rules: [
                            {
                                ...rule,
                                when: { source: "ci", signal: "failing" },
                            },
                            {
                                ...rule,
                                id: "deploys",
                                when: { source: "cd" },
                            },
                        ],
                    });
                    expect(yield* engine.receive(event("e1"))).toBe("ignored");

                    // No rule is enabled.
                    yield* Ref.set(current, {
                        ...policy,
                        rules: [{ ...rule, enabled: false }],
                    });
                    expect(yield* engine.receive(event("e2"))).toBe("ignored");

                    // The mode records and starts nothing.
                    yield* Ref.set(current, observing);
                    expect(yield* engine.receive(event("e3"))).toBe("ignored");

                    expect(yield* decisionsOf(store)).toEqual([
                        {
                            kind: "ignore",
                            reason: "no_rule_matches",
                            detail: "The rule failed-build is enabled but its `when` does not match this event: `signal` is failing, and this event has no signal. The rule deploys is enabled but its `when` does not match this event: `source` is cd, and this event came from ci.",
                        },
                        { kind: "ignore", reason: "no_enabled_rule" },
                        { kind: "ignore", reason: "mode_observe" },
                    ]);
                    expect(yield* store.tickets).toEqual([]);
                })
        );
    });

describe("the sentence of an event that started no work", () => {
    it("names the rule and the condition for a rule that does not match, and the command before the dashboard", () => {
        const refused = gate(
            {
                ...policy,
                rules: [{ ...rule, when: { row: ["alerts", "pages"] } }],
            },
            event("e1"),
            false
        );

        expect(refused).toMatchObject({ reason: "no_rule_matches" });

        const said =
            refused._tag === "Refused"
                ? refusalSentence(refused.reason, event("e1"), refused.detail)
                : "";

        expect(said).toBe(
            "Rules of the Policy are enabled, and none matches this event. The rule failed-build is enabled but its `when` does not match this event: `row` is alerts or pages, and this event came in on the row events. To see what each rule decides for an event: haumea policy rule test <source> '<event json>'. To add a rule that matches: haumea policy rule add <id> --when source=<source>, or use the dashboard's Policy page."
        );
        // A record of before this detail was kept still reads.
        expect(refusalSentence("no_rule_matches", undefined)).toContain(
            "none matches this event: the `when` of each rule leaves it out."
        );

        // No sentence of a refusal sends a person to the config file.
        for (const code of [...REFUSAL_CODES, ...OVERRIDE_CODES])
            expect(refusalSentence(code, event("e1"))).not.toMatch(
                /Policy file|haumea\.json/
            );
    });

    it("counts the rules past the fifth instead of naming each", () => {
        const many = Array.from({ length: 7 }, (_unused, index) => ({
            ...rule,
            id: `r${index}`,
            when: { source: "cd" },
        }));

        expect(mismatchesText({ ...policy, rules: many }, event("e1"))).toMatch(
            /The rule r4 is enabled .* 2 more rules did not match\.$/
        );
    });
});

describe("the sample check", () => {
    it("says what the gate and each rule decide for an event, and writes nothing", () => {
        const both: PolicyConfig = {
            ...policy,
            rules: [
                ...policy.rules,
                {
                    ...rule,
                    id: "deploys",
                    when: { source: "ci", meta: { branch: "main" } },
                },
                { ...rule, id: "old", enabled: false },
            ],
        };

        const check = sampleCheck(both, event("e1"));

        expect(check.gate).toEqual({
            admitted: true,
            strength: "inferred",
            said: "admitted as an event nobody asked for (inferred): its sender is on the bots list.",
        });
        expect(check.rules).toEqual([
            {
                id: "failed-build",
                enabled: true,
                canMatch: true,
                opens: true,
                said: "matches: every condition of its `when` holds. An accept of the assessor under it opens a Ticket.",
            },
            {
                id: "deploys",
                enabled: true,
                canMatch: false,
                opens: false,
                said: "does not match: `meta.branch` is main, and this event has no branch.",
            },
            {
                id: "old",
                enabled: false,
                canMatch: false,
                opens: false,
                said: "off. Enable it: haumea policy rule enable old",
            },
        ]);
        expect(check.opens).toBe(true);
        expect(check.said).toBe(
            "An accept of the assessor (the model) would open a Ticket under the rule failed-build."
        );
    });

    it("says the mode, the bots list or the missing rule when no work would start", () => {
        const observed = sampleCheck(observing, event("e1"));

        expect(observed.opens).toBe(false);
        expect(observed.rules[0]?.said).toContain(
            "It starts no work: The accept mode of the Policy is observe"
        );
        expect(observed.said).toMatch(
            /^No work would start\. The accept mode of the Policy is observe/
        );

        const stranger = sampleCheck(
            policy,
            event("e1", { actor: { source: "ci", id: "travis", human: false } })
        );

        expect(stranger.gate).toMatchObject({
            admitted: false,
            reason: "bot_not_listed",
        });
        expect(stranger.said).toBe(
            "No work would start. This sender is a machine that is not on the bots list of ci. Add it: haumea policy bot ci travis"
        );
        expect(stranger.rules[0]?.opens).toBe(false);

        expect(sampleCheck({ ...policy, rules: [] }, event("e1")).said).toMatch(
            /^No work would start\. No rule of the Policy is enabled/
        );

        const open = sampleCheck(
            {
                ...policy,
                rules: [
                    {
                        id: "any",
                        name: "Any",
                        enabled: true,
                        instruction: "Any.",
                    },
                ],
            },
            event("e1")
        );

        expect(open.rules[0]?.said).toMatch(
            /^can match: it has no `when`, so the assessor \(the model\) alone decides/
        );
    });

    it("says that a person's request needs no rule", () => {
        const asked = sampleCheck(
            {
                ...policy,
                sources: {
                    ci: { allowed: [{ id: "alice" }], bots: [], admission: {} },
                },
            },
            event("e1", {
                actor: { source: "ci", id: "alice", human: true },
                addressed: "mention",
            })
        );

        expect(asked.gate.strength).toBe("explicit");
        expect(asked.opens).toBe(true);
        expect(asked.rules[0]?.said).toBe(
            "not asked: a person's request needs no rule."
        );
    });
});
