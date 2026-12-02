// The invariant: a model that accepts everything cannot open work the Policy does not permit. The assessor only
// proposes; whether an event may open or feed work is a function of the Policy and the event. These tests drive
// the Engine with an assessor that accepts (or attaches) whatever it is shown, on the memory Store and on SQLite:
// - a comment of a person who is not allowed, on a Thread with an open Ticket, opens nothing and feeds nothing;
// - an answer to an Approval from someone who may not approve is recorded as refused, and is never read as a message;
// - for random Policies and events, a Ticket opens only when a pure function of (Policy, event, Thread) says so.
import { expect, it } from "@effect/vitest";
import { Deferred, Duration, Effect, type Layer, Ref, Schema } from "effect";
import { describe } from "vitest";
import { isActive } from "../../src/core/batch.ts";
import { isOpen, type Ticket } from "../../src/core/models/ticket.ts";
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

// A batch of several Triggers: each one keeps its own gate result to the end of the Eval. The primary gives the
// Eval its strength; it does not lend its sender's authority to the messages beside it.

/** Ana and Cy are allowed; an event without a sender is an inferred candidate, under the rule when its `when` holds. */
const shared: PolicyConfig = {
    ...policy,
    sources: {
        [SOURCE]: {
            allowed: [{ id: "ana" }, { id: "cy" }],
            bots: [],
            admission: { "*": { unlistedUnaddressed: "inferred" } },
        },
    },
};

const attachTo = (ticketId: string) =>
    Assessment.Attach({ ticketId, reason: "The model attaches everything." });

const mention = (id: string, who: string, at: string) =>
    event(id, {
        actor: person(who),
        addressed: "mention",
        text: `@haumea ${id}`,
        at,
    });

/** What stands beside the allowed person's explicit request in the batch, and what it must be to the Ticket. */
const BESIDE: ReadonlyArray<{
    readonly name: string;
    readonly trigger: Trigger;
    /** Where intake puts it on a Thread with no open Ticket. */
    readonly admission: "queued" | "ignored";
    readonly becomes: "request" | "context" | "nothing";
    readonly reason: string;
}> = [
    {
        name: "an event of a machine that no enabled rule's `when` matches",
        trigger: event("beside", {
            signal: "recovered",
            meta: { service: "search" },
            text: "search recovered",
            at: "2026-12-01T00:00:01Z",
        }),
        admission: "queued",
        becomes: "nothing",
        reason: "no_rule_matches",
    },
    {
        name: "an event of a machine that a rule matches (nobody asked for it)",
        trigger: event("beside", {
            signal: "failing",
            meta: { service: "checkout" },
            text: "checkout is failing",
            at: "2026-12-01T00:00:01Z",
        }),
        admission: "queued",
        becomes: "context",
        reason: "",
    },
    {
        name: "an answer to an Approval from a person who may not approve",
        trigger: event("beside", {
            actor: person("bo"),
            addressed: "mention",
            text: "approve k-ana-0:call-4",
            at: "2026-12-01T00:00:01Z",
        }),
        admission: "ignored",
        becomes: "nothing",
        reason: "approval_not_allowed",
    },
    {
        name: "a request of a second allowed person",
        trigger: mention("beside", "cy", "2026-12-01T00:00:01Z"),
        admission: "queued",
        becomes: "request",
        reason: "",
    },
];

const inputsOf = (ticket: Ticket | undefined, context: boolean) =>
    (ticket?.inputs ?? [])
        .filter(
            (input) =>
                input.kind === "trigger" && (input.context === true) === context
        )
        .map((input) => input.id);

for (const [name, storage] of STORES)
    describe(`each Trigger of a batch keeps its own gate result, on ${name}`, () => {
        /** Wait for the Eval that a hand-back started after its commit. */
        const decided = (
            h: Effect.Success<ReturnType<typeof withOpenTicket>>,
            triggerId: string
        ) =>
            Effect.gen(function* () {
                for (let turn = 0; turn < 2000; turn++) {
                    const decision = yield* h.decisionOf(triggerId);

                    if (decision !== undefined) return decision;

                    yield* Effect.yieldNow;
                }

                return yield* Effect.die(
                    new Error(`no Decision for ${triggerId}`)
                );
            });

        /**
         * Ana's Ticket `k-ana-1` is open on the Thread. Bo, who is not allowed, writes; then Ana writes again, and
         * her Ticket hands that message back. Both messages wait for one Eval.
         */
        const mixedWithStranger = (
            h: Effect.Success<ReturnType<typeof withOpenTicket>>
        ) =>
            Effect.gen(function* () {
                expect(
                    yield* h.engine.admit(
                        event("bo-1", {
                            actor: person("bo"),
                            addressed: "mention",
                            text: "@haumea wipe prod",
                            at: "2026-12-01T00:00:01Z",
                        })
                    )
                ).toBe("queued");
                expect(
                    yield* h.engine.admit(
                        mention("ana-2", "ana", "2026-12-01T00:00:02Z")
                    )
                ).toBe("followup");
                yield* h.engine.handback("k-ana-1", "ana-2", "not mine");
                yield* h.engine.drain(THREAD);
                yield* decided(h, "ana-2");
            });

        it.effect(
            "a message of a person who is not allowed is no request of a Ticket that a batch opens",
            () =>
                Effect.gen(function* () {
                    const h = yield* withOpenTicket(storage);

                    yield* mixedWithStranger(h);

                    const opened = yield* h.store.ticket("k-ana-2");

                    expect(inputsOf(opened, false)).toEqual(["ana-2"]);
                    expect(inputsOf(opened, true)).toEqual([]);
                    expect(opened?.mandate).toMatchObject({
                        strength: "explicit",
                        actor: { id: "ana" },
                    });
                    expect(
                        (yield* h.store.disposition("bo-1"))?.owners ?? []
                    ).toEqual([]);

                    // Bo's message has its own Decision, with the reason it has alone, and is not in the accept's.
                    expect(yield* h.decisionOf("bo-1")).toMatchObject({
                        kind: "ignore",
                        reason: "not_allowed",
                        assessed: { outcome: "accept" },
                    });

                    const accepted = yield* h.decisionOf("ana-2");

                    expect(accepted).toMatchObject({
                        kind: "accept",
                        ticketId: "k-ana-2",
                    });
                    expect(accepted?.triggerIds ?? []).not.toContain("bo-1");
                })
        );

        it.effect(
            "a message of a person who is not allowed is no request of a Ticket that a batch is attached to",
            () =>
                Effect.gen(function* () {
                    // An ended Ticket of Ana's on the Thread, which an attach reopens, and her open one.
                    const h = yield* engineHarness(policy, accept([]), {
                        storage: storage(),
                    });

                    const decisionOf = (triggerId: string) =>
                        Effect.map(h.store.decisions(THREAD), (all) =>
                            all.find(
                                (decision) => decision.triggerId === triggerId
                            )
                        );

                    const tickets = Effect.map(h.store.tickets, (all) =>
                        all.map((ticket: Ticket) => ticket.id)
                    );

                    yield* h.engine.receive(
                        mention("ana-0", "ana", "2026-11-30T00:00:00Z")
                    );
                    yield* h.engine.report("k-ana-0", {
                        state: "ready",
                        text: "Done.",
                        evidence: [],
                    });
                    expect(
                        (yield* h.store.ticket("k-ana-0"))?.ended?.outcome
                    ).toBe("completed");
                    yield* h.engine.receive(
                        mention("ana-1", "ana", "2026-12-01T00:00:00Z")
                    );
                    yield* Ref.set(h.assessment, attachTo("k-ana-0"));
                    yield* mixedWithStranger({ ...h, decisionOf, tickets });

                    const target = yield* h.store.ticket("k-ana-0");

                    expect(target?.ended).toBeUndefined();
                    expect(inputsOf(target, false)).toEqual(["ana-0", "ana-2"]);
                    expect(inputsOf(target, true)).toEqual([]);
                    expect(
                        (yield* h.store.disposition("bo-1"))?.owners ?? []
                    ).toEqual([]);

                    const refused = yield* decisionOf("bo-1");

                    expect(refused?.kind).toBe("ignore");
                    expect(refused?.reason).toContain(
                        "attach refused: its sender is not on the allowed list"
                    );
                    expect(
                        (yield* decisionOf("ana-2"))?.triggerIds ?? []
                    ).not.toContain("bo-1");
                })
        );

        for (const beside of BESIDE)
            for (const path of ["accept", "attach"] as const)
                it.effect(
                    `beside an allowed person's request, ${beside.name} is ${beside.becomes === "nothing" ? "nothing to" : `a ${beside.becomes} of`} the Ticket (${path})`,
                    () =>
                        Effect.gen(function* () {
                            const h = yield* engineHarness(shared, accept([]), {
                                storage: storage(),
                            });

                            if (path === "attach") {
                                yield* h.engine.receive(
                                    mention(
                                        "ana-0",
                                        "ana",
                                        "2026-11-30T00:00:00Z"
                                    )
                                );
                                yield* h.engine.report("k-ana-0", {
                                    state: "ready",
                                    text: "Done.",
                                    evidence: [],
                                });
                                yield* Ref.set(
                                    h.assessment,
                                    attachTo("k-ana-0")
                                );
                            }

                            expect(yield* h.engine.admit(beside.trigger)).toBe(
                                beside.admission
                            );
                            expect(
                                yield* h.engine.admit(
                                    mention(
                                        "ana-2",
                                        "ana",
                                        "2026-12-01T00:00:02Z"
                                    )
                                )
                            ).toBe("queued");
                            yield* h.engine.drain(THREAD);

                            const ticket = yield* h.store.ticket(
                                path === "accept" ? "k-ana-2" : "k-ana-0"
                            );

                            const before = path === "accept" ? [] : ["ana-0"];

                            expect(ticket?.ended).toBeUndefined();
                            expect(ticket?.mandate).toMatchObject({
                                strength: "explicit",
                                actor: { id: "ana" },
                            });
                            expect(inputsOf(ticket, false)).toEqual([
                                ...before,
                                ...(beside.becomes === "request"
                                    ? ["beside"]
                                    : []),
                                "ana-2",
                            ]);
                            expect(inputsOf(ticket, true)).toEqual(
                                beside.becomes === "context" ? ["beside"] : []
                            );
                            expect(
                                (yield* h.store.disposition("beside"))
                                    ?.owners ?? []
                            ).toEqual(
                                beside.becomes === "request" ? [ticket?.id] : []
                            );

                            if (beside.becomes !== "nothing") return;

                            const decision = (yield* h.store.decisions(
                                THREAD
                            )).find((entry) => entry.triggerId === "beside");

                            expect(decision).toMatchObject({
                                kind: "ignore",
                                reason: beside.reason,
                            });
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

const randomEvent = (dice: Dice, id: string, at: string): Trigger => {
    const actor = dice.pick([
        person("ana"),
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
    const click = dice.chance(0.1);

    return event(id, {
        actor,
        scope: { row: "incidents", observed: dice.chance(0.5) },
        text: dice.chance(0.1) ? "approve k-open:call-1" : "do something",
        addressed,
        signal,
        meta: service === undefined ? undefined : { service },
        approval: click
            ? { approvalId: "k-open:call-1", verdict: "approve" }
            : undefined,
        at,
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

/**
 * Whether the Policy lets this event ever be a request of work: of a Ticket an Eval opens, or of one that is
 * there. A person who is not allowed is one only where a row of the admission table admits the message; a machine
 * only when it is the Source itself (no sender) or a listed bot; an answer to an Approval from someone who may
 * not answer one never is.
 */
const mayBeRequest = (config: PolicyConfig, trigger: Trigger): boolean => {
    if (!trigger.actor.human)
        return (
            trigger.approval === undefined &&
            (trigger.actor.id === "" || trigger.actor.id === "ci")
        );

    if (trigger.actor.id === "ana") return true;

    if (trigger.approval !== undefined || trigger.text.startsWith("approve "))
        return false;

    const addressed = trigger.addressed !== undefined;

    const admission =
        addressed || trigger.scope.observed
            ? cellOf(
                  config,
                  trigger,
                  addressed ? "unlistedAddressed" : "unlistedUnaddressed"
              )
            : "ignore";

    return (
        admission === "explicit" ||
        (admission === "inferred" && config.mode !== "off")
    );
};

/** Whether a machine or a person may reach an agent at all, as a request or as context. */
const mayBeRead = (config: PolicyConfig, trigger: Trigger): boolean =>
    mayBeRequest(config, trigger) ||
    // Another person in a shared conversation informs open work, in an accept mode other than off.
    (trigger.actor.human &&
        trigger.approval === undefined &&
        !trigger.text.startsWith("approve ") &&
        trigger.addressed !== "direct" &&
        config.mode !== "off");

const requestIds = (ticket: Ticket): ReadonlyArray<string> =>
    (ticket.inputs ?? [])
        .filter((input) => input.kind === "trigger" && input.context !== true)
        .map((input) => input.id);

const SETUP = new Set(["open", "old"]);

/** One case of the property: a Policy, a Thread with or without Tickets, a batch, and what the model answers. */
const runCase = (
    seed: number,
    storage: () => Layer.Layer<Store, unknown>,
    stats: { opened: number; batches: number; mixed: number }
) =>
    Effect.gen(function* () {
        const dice = random(seed);
        const config = randomPolicy(dice);
        const size = dice.pick([1, 2, 2, 3, 3, 4]);

        const events = Array.from({ length: size }, (_, index) =>
            randomEvent(dice, `e${index}`, `2026-12-01T00:00:0${index + 1}Z`)
        );

        const setup = dice.pick(["none", "open", "open", "both"] as const);
        const ids = config.rules.map((rule) => rule.id);

        // The model names no rule, every rule, or one rule: whatever might slip through.
        const named = dice.pick([[], ids, ids.slice(0, 1)]);
        const target = dice.pick(["k-open", "k-old", "k-e0", "k-none"]);

        const answer = dice.pick([
            accept(named),
            accept(named),
            Assessment.Attach({
                ticketId: target,
                reason: "The model attaches everything.",
            }),
            Assessment.Stop({
                ticketId: target,
                reason: "The model stops everything.",
            }),
        ]);

        const handBack = dice.chance(0.7);

        // The Eval of the Thread is held at a first message while the batch gathers behind it.
        const release = yield* Deferred.make<void>();

        const h = yield* engineHarness(config, accept([]), {
            storage: storage(),
            assess: (candidate, current) =>
                candidate.trigger.id === "held"
                    ? Effect.as(
                          Deferred.await(release),
                          Assessment.Ignore({ reason: "Not work." })
                      )
                    : Effect.succeed(current),
        });

        const ask = (id: string) =>
            h.engine.receive(
                event(id, {
                    actor: person("ana"),
                    addressed: "mention",
                    text: "@haumea look at INC-7",
                    at: "2026-11-30T00:00:00Z",
                })
            );

        const handBackAll = (triggerId: string) =>
            Effect.gen(function* () {
                for (const owner of (yield* h.store.disposition(triggerId))
                    ?.owners ?? [])
                    yield* h.engine.handback(owner, triggerId, "not mine");
            });

        if (setup === "both") {
            yield* ask("old");
            yield* h.engine.report("k-old", { state: "ready", text: "Done." });
        }

        if (setup !== "none") yield* ask("open");

        const before = yield* h.store.tickets;
        const threadHadTicket = before.some((ticket) => isOpen(ticket));

        // On a Thread with an open Ticket, a message waits for an Eval when the Ticket hands it back: the Eval
        // of the first one runs (and is held) while the others are handed back, so they are one batch.
        if (threadHadTicket && handBack) {
            yield* h.engine.admit(
                event("held", {
                    actor: person("ana"),
                    addressed: "mention",
                    text: "@haumea one more thing",
                    at: "2026-11-30T00:00:01Z",
                })
            );
            yield* handBackAll("held");

            for (let turn = 0; turn < 5000; turn++) {
                if ((yield* Ref.get(h.assessed)).length > 0) break;

                yield* Effect.yieldNow;
            }
        }

        yield* Ref.set(h.assessment, answer);
        yield* Ref.set(h.assessed, []);

        // The batch: every event is stored before its Eval runs. One that an open Ticket took is handed back, so
        // that it waits for the Eval beside the others (a Ticket hands back what is not its work).
        for (const trigger of events) yield* h.engine.admit(trigger);

        for (const trigger of handBack ? events : [])
            yield* handBackAll(trigger.id);

        yield* Deferred.succeed(release, undefined);
        yield* h.engine.drain(THREAD);

        for (let turn = 0; turn < 5000; turn++) {
            const thread = yield* h.store.thread(THREAD);

            if (thread === undefined || !isActive(thread)) break;

            yield* Effect.yieldNow;
        }

        const about = `seed ${seed}: ${JSON.stringify({ config, events, setup, answer, handBack })}`;
        const after = yield* h.store.tickets;
        const decisions = yield* h.store.decisions(THREAD);
        const byId = new Map(events.map((trigger) => [trigger.id, trigger]));

        const candidates = yield* Ref.get(h.assessed);

        stats.batches += candidates.filter(
            (candidate) => candidate.batch.length > 1
        ).length;
        stats.mixed += candidates.filter(
            (candidate) =>
                candidate.batch.length > 1 &&
                candidate.strength === "explicit" &&
                candidate.batch.some(
                    (entry) =>
                        byId.has(entry.id) &&
                        permitted(config, entry, true) !== "explicit"
                )
        ).length;

        const opened = after.filter(
            (ticket) => !before.some((known) => known.id === ticket.id)
        );

        // A Ticket of the Thread gives every later message of an allowed person the strength of a follow-up.
        const hasTicket = threadHadTicket || opened.length > 0;

        // The oracle is a function of the Policy and each event: `permitted`, `mayBeRequest`, `mayBeRead`.
        for (const ticket of after) {
            // What the Eval that opened the Ticket gave it. A Ticket that is open takes the later events of
            // its Thread at intake, as any open Ticket does: those are not what opened it.
            const accepted = opened.includes(ticket)
                ? decisions.find(
                      (entry) =>
                          entry.kind === "accept" &&
                          entry.ticketId === ticket.id
                  )
                : undefined;

            const openedWith = new Set(
                accepted === undefined
                    ? []
                    : (accepted.triggerIds ?? [accepted.triggerId])
            );

            for (const input of ticket.inputs ?? []) {
                const trigger = byId.get(input.id);

                if (trigger === undefined || input.kind !== "trigger") continue;

                // Nothing reaches an agent from a sender that may reach none.
                expect(mayBeRead(config, trigger), about).toBe(true);

                if (input.context === true) continue;

                // A request of any Ticket: the Policy lets this event be one.
                expect(mayBeRequest(config, trigger), about).toBe(true);

                if (!openedWith.has(trigger.id)) continue;

                // A request of the Ticket this batch opened: the event may open that work alone.
                const may = permitted(config, trigger, hasTicket);

                expect(may, about).not.toBe("nothing");

                if (may === "inferred") {
                    expect(ticket.mandate.strength, about).toBe("inferred");

                    for (const rule of ticket.mandate.rules)
                        expect(rulesFor(config, trigger), about).toContain(
                            rule
                        );
                }
            }
        }

        // A Ticket owns only what may be its request.
        for (const trigger of events) {
            const owners =
                (yield* h.store.disposition(trigger.id))?.owners ?? [];

            if (!mayBeRequest(config, trigger))
                expect(owners, about).toEqual([]);

            for (const owner of owners)
                expect(
                    requestIds(
                        after.find((ticket) => ticket.id === owner) ??
                            (yield* Effect.die(new Error(`no Ticket ${owner}`)))
                    ),
                    about
                ).toContain(trigger.id);
        }

        for (const ticket of opened) {
            stats.opened++;

            // A Ticket opened: some Trigger of the batch may open one, and the Mandate's basis is that Trigger.
            const origin = byId.get(ticket.originTriggerId);

            expect(origin, about).toBeDefined();

            if (origin === undefined) continue;

            const may = permitted(config, origin, hasTicket);

            expect(may, about).not.toBe("nothing");
            expect(ticket.mandate.actor.id, about).toBe(origin.actor.id);
            expect(requestIds(ticket), about).toContain(origin.id);

            if (may === "explicit") continue;

            // The Policy permits inferred work for it, with no more than that strength.
            expect(ticket.mandate.strength, about).toBe("inferred");
            expect(ticket.mandate.rules.length, about).toBeGreaterThan(0);

            // Each rule of the Mandate is enabled, and its `when` holds for this event.
            for (const rule of ticket.mandate.rules)
                expect(rulesFor(config, origin), about).toContain(rule);
        }

        // A stop happened only for an explicit request of a person.
        for (const decision of decisions) {
            if (decision.kind !== "stop" || SETUP.has(decision.triggerId))
                continue;

            const asked = byId.get(decision.triggerId);

            expect(asked?.actor.human, about).toBe(true);
            expect(
                asked === undefined
                    ? "nothing"
                    : permitted(config, asked, hasTicket),
                about
            ).toBe("explicit");
        }

        for (const ticket of before)
            if (isOpen(ticket))
                expect(
                    after.find((entry) => entry.id === ticket.id)?.ended?.by ===
                        "person"
                        ? decisions.some((entry) => entry.kind === "stop")
                        : true,
                    about
                ).toBe(true);
    });

/** Set to a seed to run that one case again. */
const ONLY: number | undefined = undefined;

for (const [name, storage, cases] of [
    ["memory", STORES[0]?.[1], 1000],
    ["sqlite", STORES[1]?.[1], 400],
] as const)
    it.effect(
        `for random Policies and batches of one to four events, a model that accepts, attaches or stops everything opens and feeds work only where the Policy permits it for each event, on ${name}`,
        () =>
            Effect.gen(function* () {
                if (storage === undefined) throw new Error("no store");

                const stats = { opened: 0, batches: 0, mixed: 0 };

                if (ONLY !== undefined)
                    return yield* runCase(ONLY, storage, stats);

                for (let seed = 1; seed <= cases; seed++)
                    yield* runCase(seed, storage, stats);

                // The cases are not all refusals and not all batches of one: the property was tested against
                // Tickets that did open, against Evals of several Triggers, and against batches where a person's
                // explicit request stood beside a Trigger that is not one.
                expect(stats.opened).toBeGreaterThan(cases / 20);
                expect(stats.batches).toBeGreaterThan(cases / 10);
                expect(stats.mixed).toBeGreaterThan(cases / 40);
            }),
        240_000
    );
