// Tests of Thread membership: the pure steps on a Ticket and a Thread, then the rules as the Engine applies them.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import {
    emptyThread,
    ended,
    follow,
    join,
    leave,
    MAX_ENDED,
    toAssess,
} from "../src/core/membership.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment } from "../src/core/ports.ts";
import { engineHarness } from "./support/harness.ts";

const ticket = (id: string, threads: ReadonlyArray<string>): Ticket => ({
    id,
    title: id,
    originTriggerId: `${id}-origin`,
    mandate: {
        policyVersion: "p",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true },
        basis: { via: "addressed", source: "teams", row: "direct" },
        rules: [],
        scope: "s",
    },
    threads,
    channels: [],
    reports: [],
});

describe("membership steps", () => {
    it("joins as a participant, and a join turns a context follower into one", () => {
        const followed = follow(ticket("k1", ["a"]), emptyThread("b"));

        expect(followed?.ticket.threads).toEqual(["a", "b"]);
        expect(followed?.thread.members).toEqual({ k1: "context" });

        const joined = join(followed!.ticket, followed!.thread);

        expect(joined.ticket.threads).toEqual(["a", "b"]);
        expect(joined.thread.members).toEqual({ k1: "participant" });
    });

    it("does not make a member a context follower", () => {
        const joined = join(ticket("k1", ["a"]), emptyThread("a"));

        expect(follow(joined.ticket, joined.thread)).toBeUndefined();
    });

    it("leaves a Thread it joined, but never the Thread it opened on", () => {
        const opened = join(ticket("k1", ["a"]), emptyThread("a"));
        const attached = join(opened.ticket, emptyThread("b"));

        expect(leave(attached.ticket, opened.thread)).toBeUndefined();

        const left = leave(attached.ticket, attached.thread);

        expect(left?.ticket.threads).toEqual(["a"]);
        expect(left?.thread.members).toEqual({});
        expect(leave(left!.ticket, left!.thread)).toBeUndefined();
    });

    it("remembers the last ended participants for the Eval, and forgets a context follower", () => {
        let thread = emptyThread("a");

        for (let index = 0; index <= MAX_ENDED; index++)
            thread = join(ticket(`k${index}`, ["a"]), thread).thread;

        thread = follow(ticket("kc", ["x"]), thread)!.thread;

        for (let index = 0; index <= MAX_ENDED; index++)
            thread = ended(`k${index}`, thread);

        thread = ended("kc", thread);

        expect(thread.members).toEqual({});
        expect(thread.ended).toEqual(["k1", "k2", "k3", "k4", "k5"]);

        // A reopened Ticket leaves the ended list and takes part again.
        const reopened = join(ticket("k3", ["a"]), thread).thread;

        expect(reopened.members).toEqual({ k3: "participant" });
        expect(toAssess(reopened)).toEqual(["k3", "k1", "k2", "k4", "k5"]);
    });
});

const policy: PolicyConfig = {
    mode: "auto",
    rules: [],
    sources: {
        teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
    },
    tools: [],
};

/** A direct chat: one Thread for the whole conversation. */
const direct = (id: string, text: string): Trigger => ({
    id,
    source: "teams",
    threads: ["teams:dm-alice"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "direct",
    scope: { row: "direct", observed: false },
    text,
    channels: [{ source: "teams", address: "dm-alice" }],
    at: "2026-11-07T00:00:00Z",
});

const accept = Assessment.Accept({
    title: "Work",
    scope: "Do the work",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

describe("membership in the Engine", () => {
    it.effect(
        "opens a new Ticket for an unrelated request in a direct chat after the last one ended",
        () =>
            Effect.gen(function* () {
                const { engine, store, assessed } = yield* engineHarness(
                    policy,
                    accept
                );

                yield* engine.receive(
                    direct("m1", "restart the checkout pods")
                );
                yield* engine.report("k-m1", { state: "ready", text: "done" });

                expect(
                    yield* engine.receive(
                        direct("m2", "what is the Jira backlog?")
                    )
                ).toBe("accepted");

                const cards = yield* Ref.get(assessed);

                expect(cards.map((card) => card.trigger.id)).toEqual([
                    "m1",
                    "m2",
                ]);
                // The Eval saw the ended Ticket, so it could have reopened it.
                expect(cards[1]?.tickets.map((entry) => entry.id)).toEqual([
                    "k-m1",
                ]);
                expect((yield* store.ticket("k-m1"))?.assignments).toHaveLength(
                    1
                );
                expect(
                    (yield* store.thread("teams:dm-alice"))?.members
                ).toEqual({ "k-m2": "participant" });
                expect((yield* store.thread("teams:dm-alice"))?.ended).toEqual([
                    "k-m1",
                ]);
            })
    );

    it.effect(
        "gives a context follower its Thread's messages as information, and none after its follow ran out",
        () =>
            Effect.gen(function* () {
                const { engine, store } = yield* engineHarness(policy, accept);

                yield* engine.receive(direct("m1", "watch checkout"));
                expect(yield* engine.follow("k-m1", "datadog:monitor:7")).toBe(
                    true
                );

                const alert = (id: string): Trigger => {
                    const { addressed: _none, ...base } = direct(
                        id,
                        "monitor 7 triggered"
                    );

                    return {
                        ...base,
                        source: "datadog",
                        threads: ["datadog:monitor:7"],
                        actor: { source: "datadog", id: "", human: false },
                        scope: { row: "alerts", observed: true },
                    };
                };

                yield* engine.receive(alert("a1"));
                expect(
                    (yield* store.ticket("k-m1"))?.inputs?.find(
                        (input) => input.id === "a1"
                    )?.context
                ).toBe(true);

                // A context follow does not keep a ready Ticket open (dsh): it ends now.
                yield* engine.report("k-m1", { state: "ready", text: "done" });
                expect((yield* store.ticket("k-m1"))?.ended?.outcome).toBe(
                    "completed"
                );

                const thread = yield* store.thread("datadog:monitor:7");

                expect(thread?.members).toEqual({});
                expect(thread?.ended).toEqual([]);
            })
    );

    it.effect(
        "does not rejoin other Threads a reopened Ticket had joined: their messages go to an Eval (as decided)",
        () =>
            Effect.gen(function* () {
                const { engine, store, assessment } = yield* engineHarness(
                    policy,
                    accept
                );

                const on = (
                    id: string,
                    text: string,
                    key: string
                ): Trigger => ({
                    ...direct(id, text),
                    threads: [`teams:${key}`],
                    channels: [{ source: "teams", address: key }],
                });

                yield* engine.receive(
                    direct("m1", "restart the checkout pods")
                );
                yield* Ref.set(
                    assessment,
                    Assessment.Attach({ ticketId: "k-m1", reason: "same work" })
                );
                expect(
                    yield* engine.receive(on("m2", "checkout is slow", "ops"))
                ).toBe("attached");
                yield* engine.report("k-m1", { state: "ready", text: "done" });
                expect(
                    yield* engine.receive(on("m3", "still broken", "incident"))
                ).toBe("attached");

                expect((yield* store.ticket("k-m1"))?.ended).toBeUndefined();
                expect(
                    (yield* store.thread("teams:incident"))?.members
                ).toEqual({ "k-m1": "participant" });
                expect(
                    (yield* store.thread("teams:dm-alice"))?.members
                ).toEqual({ "k-m1": "participant" });
                // The Thread it had joined before it ended still lists it as ended, and does not reach it.
                expect((yield* store.thread("teams:ops"))?.members).toEqual({});
                expect((yield* store.thread("teams:ops"))?.ended).toEqual([
                    "k-m1",
                ]);
            })
    );

    it.effect(
        "rejoins the Thread a reopened Ticket opened on, when an attach from another Thread reopens it",
        () =>
            Effect.gen(function* () {
                const { engine, store, assessment } = yield* engineHarness(
                    policy,
                    accept
                );

                yield* engine.receive(
                    direct("m1", "restart the checkout pods")
                );
                yield* engine.report("k-m1", { state: "ready", text: "done" });
                yield* Ref.set(
                    assessment,
                    Assessment.Attach({ ticketId: "k-m1", reason: "same work" })
                );

                expect(
                    yield* engine.receive({
                        ...direct("m2", "checkout is broken again"),
                        threads: ["teams:ops"],
                        channels: [{ source: "teams", address: "ops" }],
                    })
                ).toBe("attached");

                expect((yield* store.ticket("k-m1"))?.ended).toBeUndefined();
                expect((yield* store.thread("teams:ops"))?.members).toEqual({
                    "k-m1": "participant",
                });
                expect(
                    (yield* store.thread("teams:dm-alice"))?.members
                ).toEqual({ "k-m1": "participant" });
                expect((yield* store.thread("teams:dm-alice"))?.ended).toEqual(
                    []
                );
            })
    );
});
