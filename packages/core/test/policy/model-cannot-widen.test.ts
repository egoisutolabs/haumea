// The invariant: a model that accepts everything cannot open work the Policy does not permit. The assessor only
// proposes; whether an event may open or feed work is a function of the Policy and the event. These tests drive
// the Engine with an assessor that accepts (or attaches) whatever it is shown, on the memory Store and on SQLite:
// - a comment of a person who is not allowed, on a Thread with an open Ticket, opens nothing and feeds nothing;
// - an answer to an Approval from someone who may not approve is recorded as refused, and is never read as a message;
// - for random Policies and events, a Ticket opens only when a pure function of (Policy, event, Thread) says so.
import { expect, it } from "@effect/vitest";
import { Duration, Effect, type Layer, Ref, Schema } from "effect";
import { describe } from "vitest";
import type { Ticket } from "../../src/core/models/ticket.ts";
import { Trigger } from "../../src/core/models/trigger.ts";
import type {
    Admission,
    PolicyConfig,
    Rule,
} from "../../src/core/policy/config.ts";
import { refusalSentence } from "../../src/core/policy/reasons.ts";
import { Assessment, type Store } from "../../src/core/ports.ts";
import { MemoryStore } from "../../src/store/memory.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { engineHarness } from "../support/harness.ts";

const STORES: ReadonlyArray<
    readonly [string, () => Layer.Layer<Store, unknown>]
> = [
    ["memory", () => MemoryStore],
    ["sqlite", () => sqliteAt(":memory:")],
];

const SOURCE = "incidents";
const THREAD = `${SOURCE}:INC-7`;

const sev1: Rule = {
    id: "sev1-checkout",
    name: "Sev1 of checkout",
    enabled: true,
    instruction: "Acknowledge a failing sev1 incident of checkout.",
    when: { signal: "failing", meta: { service: "checkout" } },
    tools: ["beacon_ack"],
};

const policy: PolicyConfig = {
    mode: "auto",
    rules: [sev1],
    sources: {
        [SOURCE]: { allowed: [{ id: "ana" }], bots: [], admission: {} },
    },
    tools: [{ tool: "beacon_ack", tier: "auto" }],
};

/** The fields of an event that a test names. One that is given as nothing is left out. */
type Given = { readonly [Key in keyof Trigger]?: Trigger[Key] | undefined };

const event = (id: string, fields: Given): Trigger =>
    Schema.decodeUnknownSync(Trigger)({
        id,
        source: SOURCE,
        threads: [THREAD],
        actor: { source: SOURCE, id: "", human: false },
        scope: { row: "incidents", observed: true },
        text: "",
        channels: [{ source: SOURCE, address: "INC-7" }],
        at: "2026-12-01T00:00:00Z",
        ...Object.fromEntries(
            Object.entries(fields).filter(([, value]) => value !== undefined)
        ),
    });

const person = (id: string) => ({ source: SOURCE, id, human: true });

const accept = (rules: ReadonlyArray<string>) =>
    Assessment.Accept({
        title: "Work",
        scope: "Do it",
        rules,
        acknowledgement: "",
        reason: "The model accepts everything.",
    });

/** The Engine with an open Ticket on the incident's Thread, which Ana asked for. */
const withOpenTicket = (storage: () => Layer.Layer<Store, unknown>) =>
    Effect.gen(function* () {
        const h = yield* engineHarness(policy, accept([]), {
            storage: storage(),
        });

        expect(
            yield* h.engine.receive(
                event("ana-1", {
                    actor: person("ana"),
                    addressed: "mention",
                    text: "@haumea look at INC-7",
                })
            )
        ).toBe("accepted");

        const tickets = Effect.map(h.store.tickets, (all) =>
            all.map((ticket: Ticket) => ticket.id)
        );

        const decisionOf = (triggerId: string) =>
            Effect.map(h.store.decisions(THREAD), (all) =>
                all.find((decision) => decision.triggerId === triggerId)
            );

        return { ...h, tickets, decisionOf };
    });

for (const [name, storage] of STORES)
    describe(`a model that accepts everything cannot open work the Policy does not permit, on ${name}`, () => {
        for (const named of [[], ["sev1-checkout"]] as const)
            it.effect(
                `a comment of a person who is not allowed, on a Thread with an open Ticket, opens no Ticket (the accept names ${named.length === 0 ? "no rule" : "the rule"})`,
                () =>
                    Effect.gen(function* () {
                        const h = yield* withOpenTicket(storage);

                        yield* Ref.set(h.assessment, accept(named));

                        // Bo is not on the allowed list, no admission row admits him, and the comment does not
                        // meet the rule's `when` (it has no signal).
                        expect(
                            yield* h.engine.receive(
                                event("bo-1", {
                                    actor: person("bo"),
                                    addressed: "mention",
                                    text: "@haumea restart it",
                                })
                            )
                        ).toBe("ignored");

                        expect(yield* h.tickets).toEqual(["k-ana-1"]);

                        // The Decision is the Policy's, and keeps what the model said apart from it.
                        expect(yield* h.decisionOf("bo-1")).toMatchObject({
                            kind: "ignore",
                            reason: "not_allowed",
                            assessed: { outcome: "accept" },
                        });
                    })
            );

        it.effect(
            "such a comment adds no request to the open Ticket when the model attaches it",
            () =>
                Effect.gen(function* () {
                    const h = yield* withOpenTicket(storage);
                    const before = yield* h.store.ticket("k-ana-1");

                    yield* Ref.set(
                        h.assessment,
                        Assessment.Attach({
                            ticketId: "k-ana-1",
                            reason: "The model attaches everything.",
                        })
                    );

                    expect(
                        yield* h.engine.receive(
                            event("bo-1", {
                                actor: person("bo"),
                                addressed: "mention",
                                text: "@haumea restart it",
                            })
                        )
                    ).toBe("ignored");

                    const after = yield* h.store.ticket("k-ana-1");

                    // Nothing of Bo's became a request of the Ticket: every Input that is one is Ana's.
                    expect(
                        (after?.inputs ?? []).filter(
                            (input) => input.context !== true
                        )
                    ).toEqual(
                        (before?.inputs ?? []).filter(
                            (input) => input.context !== true
                        )
                    );
                    expect((yield* h.decisionOf("bo-1"))?.reason).toContain(
                        "attach refused: its sender is not on the allowed list"
                    );
                })
        );

        it.effect(
            "a comment that an admission row admits opens work only under a rule whose `when` holds for it",
            () =>
                Effect.gen(function* () {
                    const h = yield* withOpenTicket(storage);

                    // Everybody's addressed message is an inferred candidate here.
                    yield* Ref.set(h.policy, {
                        ...policy,
                        sources: {
                            [SOURCE]: {
                                allowed: [{ id: "ana" }],
                                bots: [],
                                admission: {
                                    "*": { unlistedAddressed: "inferred" },
                                },
                            },
                        },
                    });
                    yield* Ref.set(h.assessment, accept(["sev1-checkout"]));

                    // No signal: the rule's `when` does not hold, so the accept does not stand.
                    yield* h.engine.receive(
                        event("bo-1", {
                            actor: person("bo"),
                            addressed: "mention",
                            text: "@haumea restart it",
                        })
                    );
                    expect(yield* h.tickets).toEqual(["k-ana-1"]);
                    expect((yield* h.decisionOf("bo-1"))?.reason).toBe(
                        "no_rule_matches"
                    );

                    // The same sender with an event the rule is for: the Policy permits it.
                    expect(
                        yield* h.engine.receive(
                            event("bo-2", {
                                actor: person("bo"),
                                addressed: "mention",
                                text: "@haumea checkout is down",
                                signal: "failing",
                                meta: { service: "checkout" },
                            })
                        )
                    ).toBe("accepted");
                    expect(
                        (yield* h.store.ticket("k-bo-2"))?.mandate
                    ).toMatchObject({
                        strength: "inferred",
                        rules: ["sev1-checkout"],
                    });
                })
        );

        for (const form of ["click", "text"] as const)
            it.effect(
                `an answer to an Approval (${form}) from a person who may not approve is refused with a sentence, and is not read as a message`,
                () =>
                    Effect.gen(function* () {
                        const h = yield* withOpenTicket(storage);
                        const approvalId = "k-ana-1:call-4";

                        yield* Effect.forkChild(
                            h.approvals.request(
                                {
                                    id: approvalId,
                                    ticketId: "k-ana-1",
                                    tool: "beacon_ack",
                                    summary: "incident=INC-7",
                                    channels: [
                                        { source: SOURCE, address: "INC-7" },
                                    ],
                                },
                                Duration.minutes(30),
                                Effect.void
                            )
                        );
                        yield* Effect.yieldNow;

                        const assessedBefore = (yield* Ref.get(h.assessed))
                            .length;

                        const answer = event("bo-click", {
                            actor: person("bo"),
                            addressed: "mention",
                            text: `approve ${approvalId}`,
                            approval:
                                form === "click"
                                    ? { approvalId, verdict: "approve" }
                                    : undefined,
                        });

                        expect(yield* h.engine.receive(answer)).toBe("ignored");

                        // The call still waits, no model read the answer, and no Ticket opened.
                        expect(
                            (yield* h.approvals.pending).map(
                                (request) => request.id
                            )
                        ).toEqual([approvalId]);
                        expect((yield* Ref.get(h.assessed)).length).toBe(
                            assessedBefore
                        );
                        expect(yield* h.tickets).toEqual(["k-ana-1"]);

                        const decision = yield* h.decisionOf("bo-click");

                        expect(decision).toMatchObject({
                            kind: "ignore",
                            reason: "approval_not_allowed",
                        });
                        expect(
                            refusalSentence("approval_not_allowed", answer)
                        ).toBe(
                            "This person answered an Approval and is not on the allowed list of incidents, so the answer did not count: the call still waits for an allowed person, and nothing else was started. Add the person: haumea policy allow incidents bo"
                        );

                        // An allowed person's answer still counts.
                        expect(
                            yield* h.engine.receive(
                                event("ana-click", {
                                    actor: person("ana"),
                                    text: "",
                                    approval: {
                                        approvalId,
                                        verdict: "approve",
                                    },
                                })
                            )
                        ).toBe("approval");
                        expect(yield* h.approvals.pending).toEqual([]);
                    })
            );
    });

// The property: over random Policies and events, with a model that always accepts.

/** A small seeded generator, so a failure names a case that runs again. */
const random = (seed: number) => {
    let state = seed;

    const next = () => {
        state = (state + 0x6d2b79f5) | 0;

        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };

    return {
        pick: <A>(options: ReadonlyArray<A>): A =>
            // SAFETY: the index is below the length, and no list here is empty.
            options[Math.floor(next() * options.length)] as A,
        chance: (odds: number) => next() < odds,
    };
};

type Dice = ReturnType<typeof random>;

const WHENS: ReadonlyArray<Rule["when"]> = [
    undefined,
    { signal: "failing" },
    { meta: { service: "checkout" } },
    { source: "elsewhere" },
    { signal: "failing", meta: { service: "checkout" } },
];

const ADMISSIONS: ReadonlyArray<Admission | undefined> = [
    undefined,
    "ignore",
    "inferred",
    "explicit",
];

const randomPolicy = (dice: Dice): PolicyConfig => ({
    mode: dice.pick(["off", "observe", "auto", "auto"] as const),
    rules: ["r1", "r2"].slice(0, dice.pick([0, 1, 2, 2])).map((id) => {
        const when = dice.pick(WHENS);

        const rule = {
            id,
            name: id,
            enabled: dice.chance(0.8),
            instruction: "Work on it.",
        };

        return when === undefined ? rule : { ...rule, when };
    }),
    sources: {
        [SOURCE]: {
            allowed: [{ id: "ana" }],
            bots: [{ id: "ci" }],
            admission: dice.chance(0.3)
                ? {}
                : {
                      [dice.pick(["*", "incidents"])]: Object.fromEntries(
                          (
                              [
                                  "listedUnaddressed",
                                  "unlistedAddressed",
                                  "unlistedUnaddressed",
                              ] as const
                          ).flatMap((cell) => {
                              const admission = dice.pick(ADMISSIONS);

                              return admission === undefined
                                  ? []
                                  : [[cell, admission]];
                          })
                      ),
                  },
        },
    },
    tools: [],
});

const randomEvent = (dice: Dice): Trigger => {
    const actor = dice.pick([
        person("ana"),
        person("bo"),
        person("bo"),
        { source: SOURCE, id: "ci", human: false },
        { source: SOURCE, id: "rogue", human: false },
        { source: SOURCE, id: "", human: false },
    ]);

    const addressed = dice.pick([undefined, "mention", "direct"] as const);
    const signal = dice.pick([undefined, "failing", "recovered"] as const);
    const service = dice.pick([undefined, "checkout", "search"]);
    const click = dice.chance(0.15);

    return event("e", {
        actor,
        scope: { row: "incidents", observed: dice.chance(0.5) },
        text: dice.chance(0.15) ? "approve k-open:call-1" : "do something",
        addressed,
        signal,
        meta: service === undefined ? undefined : { service },
        approval: click
            ? { approvalId: "k-open:call-1", verdict: "approve" }
            : undefined,
    });
};

// The oracle: what the Policy permits, written from the Policy's own words (docs/002) and not from the gate's code.

const holds = (when: Rule["when"], trigger: Trigger): boolean =>
    when === undefined ||
    ((when.source === undefined || when.source === trigger.source) &&
        (when.signal === undefined || when.signal === trigger.signal) &&
        Object.entries(when.meta ?? {}).every(
            ([key, value]) => trigger.meta?.[key] === value
        ));

/** The enabled rules an event may open inferred work under. */
const rulesFor = (
    config: PolicyConfig,
    trigger: Trigger
): ReadonlyArray<string> =>
    config.rules
        .filter((rule) => rule.enabled && holds(rule.when, trigger))
        .map((rule) => rule.id);

const cellOf = (
    config: PolicyConfig,
    trigger: Trigger,
    cell: "listedUnaddressed" | "unlistedAddressed" | "unlistedUnaddressed"
): Admission => {
    const rows = config.sources[SOURCE]?.admission ?? {};
    const row = rows[trigger.scope.row] ?? rows["*"];

    return (
        row?.[cell] ?? (cell === "listedUnaddressed" ? "inferred" : "ignore")
    );
};

/** What the Policy lets this event open: explicit work, inferred work under some rules, or nothing. */
const permitted = (
    config: PolicyConfig,
    trigger: Trigger,
    threadHasTicket: boolean
): "explicit" | "inferred" | "nothing" => {
    const listed = trigger.actor.human && trigger.actor.id === "ana";
    const addressed = trigger.addressed !== undefined;

    const inferred =
        config.mode === "auto" && rulesFor(config, trigger).length > 0
            ? "inferred"
            : "nothing";

    if (!trigger.actor.human) {
        // A click of a machine names an Approval and is never a message.
        if (trigger.approval !== undefined) return "nothing";

        const known = trigger.actor.id === "" || trigger.actor.id === "ci";

        if (!known || !(addressed || trigger.scope.observed)) return "nothing";

        return trigger.actor.id === "ci" ||
            cellOf(config, trigger, "unlistedUnaddressed") === "inferred"
            ? inferred
            : "nothing";
    }

    // An answer to an Approval from a person who may not answer one is never a message.
    const answers =
        trigger.approval !== undefined || trigger.text.startsWith("approve ");

    if (!listed && answers) return "nothing";

    // An allowed person asks by addressing haumea, or by writing on a Thread of work.
    if (listed && (addressed || threadHasTicket)) return "explicit";

    const cell = listed
        ? "listedUnaddressed"
        : addressed
          ? "unlistedAddressed"
          : "unlistedUnaddressed";

    const admission =
        addressed || trigger.scope.observed
            ? cellOf(config, trigger, cell)
            : "ignore";

    if (admission === "explicit") return "explicit";

    return admission === "inferred" ? inferred : "nothing";
};

for (const [name, storage, cases] of [
    ["memory", STORES[0]?.[1], 400],
    ["sqlite", STORES[1]?.[1], 80],
] as const)
    it.effect(
        `for random Policies and events, a model that always accepts opens a Ticket only where the Policy permits it, on ${name}`,
        () =>
            Effect.gen(function* () {
                if (storage === undefined) throw new Error("no store");

                let opened = 0;

                for (let seed = 1; seed <= cases; seed++) {
                    const dice = random(seed);
                    const config = randomPolicy(dice);
                    const trigger = randomEvent(dice);
                    const threadHasTicket = dice.chance(0.5);
                    const ids = config.rules.map((rule) => rule.id);

                    // The model names no rule, every rule, or one rule: whatever might slip through.
                    const named = dice.pick([[], ids, ids.slice(0, 1)]);

                    const h = yield* engineHarness(config, accept([]), {
                        storage: storage(),
                    });

                    if (threadHasTicket)
                        yield* h.engine.receive(
                            event("open", {
                                actor: person("ana"),
                                addressed: "mention",
                                text: "@haumea look at INC-7",
                            })
                        );

                    yield* Ref.set(h.assessment, accept(named));
                    yield* h.engine.receive(trigger);

                    const ticket = yield* h.store.ticket("k-e");
                    const may = permitted(config, trigger, threadHasTicket);
                    const about = `seed ${seed}: ${JSON.stringify({ config, trigger, threadHasTicket, named })}`;

                    if (ticket === undefined) continue;

                    opened++;

                    // A Ticket opened: the Policy permits one for this event, with no more than that strength.
                    expect(may, about).not.toBe("nothing");

                    if (may === "inferred") {
                        expect(ticket.mandate.strength, about).toBe("inferred");
                        expect(
                            ticket.mandate.rules.length,
                            about
                        ).toBeGreaterThan(0);

                        // Each rule of the Mandate is enabled, and its `when` holds for this event.
                        for (const rule of ticket.mandate.rules)
                            expect(rulesFor(config, trigger), about).toContain(
                                rule
                            );
                    }
                }

                // The cases are not all refusals: the property was tested against Tickets that did open.
                expect(opened).toBeGreaterThan(cases / 20);
            }),
        120_000
    );
