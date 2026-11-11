// Regressions of the rule audit against dsh-superagent: each test is a rule that dsh has and haumea did not, as a
// witness of the audit showed it.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref, Schema } from "effect";
import { primaryOf, type Admitted } from "../../src/core/batch.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import { PolicyConfig } from "../../src/core/policy/config.ts";
import { Assessment } from "../../src/core/ports.ts";
import { engineHarness } from "../support/harness.ts";

const rule = {
    id: "r",
    name: "Rule",
    enabled: true,
    instruction: "Fix small defects.",
};

const policy: PolicyConfig = {
    mode: "auto",
    rules: [rule],
    sources: {
        chat: {
            allowed: [{ id: "alice" }],
            bots: [{ id: "bot" }],
            admission: { room: { unlistedUnaddressed: "inferred" } },
        },
    },
    tools: [],
};

const message = (id: string, extra: Partial<Trigger> = {}): Trigger => ({
    id,
    source: "chat",
    threads: ["chat:t"],
    actor: { source: "chat", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "room", observed: true },
    text: "Fix the typo",
    channels: [{ source: "chat", address: "room" }],
    at: "2026-11-11T00:00:00.000Z",
    ...extra,
});

const bot = (id: string) =>
    message(id, { actor: { source: "chat", id: "bot", human: false } });

const accept = Assessment.Accept({
    title: "Fix",
    scope: "small",
    rules: ["r"],
    acknowledgement: "Fixing it",
    reason: "requested",
});

const admitted = (trigger: Trigger): Admitted => ({
    trigger,
    strength: "explicit",
    basis: { via: "addressed", source: "chat", row: "room" },
});

describe("the Policy's rules", () => {
    it("needs an id of its own for each rule, and a name and an instruction with text", () => {
        const decode = Schema.decodeUnknownSync(PolicyConfig);

        expect(decode(policy).rules).toHaveLength(1);
        expect(() => decode({ ...policy, rules: [rule, rule] })).toThrow();
        expect(() =>
            decode({ ...policy, rules: [{ ...rule, name: "" }] })
        ).toThrow();
        expect(() =>
            decode({ ...policy, rules: [{ ...rule, instruction: "" }] })
        ).toThrow();
        expect(() =>
            decode({
                ...policy,
                rules: [{ ...rule, instruction: "x".repeat(2001) }],
            })
        ).toThrow();
    });
});

describe("a batch", () => {
    it("takes the newest message by the time of the event as its primary, not the last that came", () => {
        const newer = message("new", { at: "2026-11-11T00:00:30.000Z" });

        expect(
            primaryOf([admitted(newer), admitted(message("old"))])?.trigger.id
        ).toBe("new");
        // Of two with one time, the later in the batch.
        expect(
            primaryOf([admitted(message("a")), admitted(message("b"))])?.trigger
                .id
        ).toBe("b");
    });

    it.effect(
        "opens no second Ticket when a message that a Ticket owns is queued again",
        () =>
            Effect.gen(function* () {
                const h = yield* engineHarness(policy, accept);

                yield* h.engine.admit(message("secondary"));
                yield* h.engine.admit(message("primary"));
                yield* h.engine.drain("chat:t");
                expect(yield* h.store.tickets).toHaveLength(1);

                yield* h.engine.reevaluate("secondary");
                yield* h.engine.drain("chat:t");
                expect(yield* h.store.tickets).toHaveLength(1);
            })
    );

    it.effect(
        "takes part in every Thread of its messages, and answers in each of their conversations",
        () =>
            Effect.gen(function* () {
                const h = yield* engineHarness(policy, accept);

                yield* h.engine.admit(
                    message("first", {
                        threads: ["chat:t", "chat:side"],
                        channels: [{ source: "chat", address: "side-room" }],
                    })
                );
                yield* h.engine.admit(message("second"));
                yield* h.engine.drain("chat:t");

                const ticket = (yield* h.store.tickets)[0];

                expect(ticket?.threads).toEqual(["chat:t", "chat:side"]);
                expect((yield* h.store.thread("chat:side"))?.members).toEqual({
                    [ticket?.id ?? ""]: "participant",
                });
                expect(ticket?.channels).toEqual([
                    { source: "chat", address: "room" },
                    { source: "chat", address: "side-room" },
                ]);
            })
    );
});

describe("a Decision", () => {
    it.effect(
        "keeps the judgment it replaces when its message is assessed again",
        () =>
            Effect.gen(function* () {
                const h = yield* engineHarness(
                    policy,
                    Assessment.Ignore({ reason: "first" })
                );

                yield* h.engine.receive(message("audit"));
                yield* Ref.set(
                    h.assessment,
                    Assessment.Ignore({ reason: "second" })
                );
                yield* h.engine.reevaluate("audit");
                yield* h.engine.drain("chat:t");

                const [decision] = yield* h.store.decisions("chat:t");

                expect(decision?.reason).toBe("second");
                expect(decision?.earlier).toMatchObject([
                    { kind: "ignore", reason: "first" },
                ]);
            })
    );
});

describe("a Ticket's Threads", () => {
    it.effect(
        "cannot lose, by its agent, a Thread that its Source bound to it",
        () =>
            Effect.gen(function* () {
                const h = yield* engineHarness(policy, accept);

                yield* h.engine.receive(message("origin"));
                yield* h.engine.bindThread("k-origin", "chat:pr", true);

                expect(
                    yield* h.engine.unrelated(
                        "k-origin",
                        "chat:pr",
                        "not related"
                    )
                ).toBe(false);
                expect((yield* h.store.ticket("k-origin"))?.threads).toContain(
                    "chat:pr"
                );
            })
    );
});

describe("a Thread that a Source binds", () => {
    it.effect("has at most one open Ticket that owns it", () =>
        Effect.gen(function* () {
            const h = yield* engineHarness(policy, accept);

            yield* h.engine.receive(message("one"));
            yield* h.engine.receive(message("two", { threads: ["chat:u"] }));
            yield* h.engine.bindThread("k-one", "chat:pr", true);
            yield* h.engine.bindThread("k-two", "chat:pr", true);

            const own = (id: string) =>
                Effect.map(
                    h.store.ticket(id),
                    (ticket) =>
                        ticket?.follows?.find(
                            (follow) => follow.thread === "chat:pr"
                        )?.own
                );

            expect(yield* own("k-one")).toBe(true);
            // The second follows the Thread, and does not own it.
            expect(yield* own("k-two")).toBe(false);
        })
    );
});

describe("a Ticket that waits for a person", () => {
    it.effect(
        "is not woken by a bot's message, and gets it with the person's next message",
        () =>
            Effect.gen(function* () {
                const h = yield* engineHarness(policy, accept);

                yield* h.engine.receive(message("origin"));
                yield* h.engine.report("k-origin", {
                    state: "blocked",
                    text: "Need a person",
                });
                yield* h.engine.receive(bot("bot-after-block"));

                const waiting = yield* h.store.ticket("k-origin");

                expect(waiting?.held).toEqual(["bot-after-block"]);
                expect(waiting?.undelivered).not.toContain("bot-after-block");

                // The person answers: both go to the agent, the bot's first.
                yield* h.engine.receive(
                    message("answer", { at: "2026-11-11T00:05:00.000Z" })
                );

                const answered = yield* h.store.ticket("k-origin");

                expect(answered?.undelivered?.slice(-2)).toEqual([
                    "bot-after-block",
                    "answer",
                ]);
                expect(answered?.held).toBeUndefined();
            })
    );

    it.effect("takes a bot's message at once while it works", () =>
        Effect.gen(function* () {
            const h = yield* engineHarness(policy, accept);

            yield* h.engine.receive(message("origin"));
            yield* h.engine.receive(bot("bot-while-working"));

            const ticket = yield* h.store.ticket("k-origin");

            expect(ticket?.undelivered).toContain("bot-while-working");
            expect(ticket?.held).toBeUndefined();
        })
    );
});
