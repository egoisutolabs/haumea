// Tests of the state ports. Each case runs on the memory adapters and on the SQLite adapters.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Prompt } from "effect/ai";
import { Journal, MemoryJournal } from "../src/agent/journal.ts";
import { userMessage } from "../src/agent/loop.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import { Store } from "../src/core/ports.ts";
import { MemoryTimers, Timers } from "../src/core/timers.ts";
import { MemoryStore } from "../src/store/memory.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";

const adapters = {
    memory: Layer.mergeAll(MemoryStore, MemoryJournal, MemoryTimers),
    sqlite: sqliteAt(":memory:"),
};

const trigger: Trigger = {
    id: "teams:1",
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "why is checkout slow?",
    channels: [{ source: "teams", address: "s\nc1" }],
    at: "2026-11-05T00:00:00Z",
};

const ticket: Ticket = {
    id: "k-teams:1",
    title: "Checkout latency",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: trigger.actor,
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "Answer",
    },
    originTriggerId: trigger.id,
    threads: ["teams:c1"],
    channels: trigger.channels,
    reports: [],
};

const toolCall = Prompt.makeMessage("assistant", {
    content: [
        Prompt.makePart("tool-call", {
            id: "c1",
            name: "jira_create_issue",
            params: { summary: "x" },
            providerExecuted: false,
        }),
    ],
});

for (const [name, layer] of Object.entries(adapters)) {
    describe(`state on ${name}`, () => {
        it.effect("stores and reads domain records", () =>
            Effect.gen(function* () {
                const store = yield* Store;

                yield* store.transact(
                    Effect.gen(function* () {
                        yield* store.saveTrigger(trigger);
                        yield* store.saveTicket(ticket);
                    })
                );

                expect(yield* store.trigger(trigger.id)).toEqual(trigger);
                expect(yield* store.ticket(ticket.id)).toEqual(ticket);
                expect(yield* store.trigger("missing")).toBeUndefined();

                const ended = {
                    ...ticket,
                    ended: { by: "executor", outcome: "completed", at: "t" },
                } as const;

                yield* store.saveTicket(ended);

                expect(
                    (yield* store.tickets).map((item) => item.ended?.outcome)
                ).toEqual(["completed"]);
            }).pipe(Effect.provide(layer))
        );

        it.effect("keeps a transcript in order, with tool calls", () =>
            Effect.gen(function* () {
                const journal = yield* Journal;

                yield* journal.append(ticket.id, userMessage("hello"));
                yield* journal.append(ticket.id, toolCall);

                const transcript = yield* journal.transcript(ticket.id);

                expect(transcript.map((message) => message.role)).toEqual([
                    "user",
                    "assistant",
                ]);
                expect(JSON.stringify(transcript[1])).toContain(
                    "jira_create_issue"
                );
            }).pipe(Effect.provide(layer))
        );

        it.effect(
            "starts the transcript from a checkpoint, then the messages after it",
            () =>
                Effect.gen(function* () {
                    const journal = yield* Journal;

                    yield* journal.append(ticket.id, userMessage("one"));
                    yield* journal.append(ticket.id, userMessage("two"));
                    yield* journal.checkpoint(ticket.id, [
                        userMessage("summary of one and two"),
                    ]);
                    yield* journal.append(ticket.id, userMessage("three"));

                    const text = JSON.stringify(
                        yield* journal.transcript(ticket.id)
                    );

                    expect(text).toContain("summary of one and two");
                    expect(text).toContain("three");
                    expect(text).not.toContain('"one"');
                }).pipe(Effect.provide(layer))
        );

        it.effect(
            "reports a tool call with an intent and no outcome as unfinished",
            () =>
                Effect.gen(function* () {
                    const journal = yield* Journal;

                    const intent = (id: string) => ({
                        id,
                        ticketId: ticket.id,
                        tool: "jira_create_issue",
                        args: { summary: "x" },
                        replay: "unsafe" as const,
                    });

                    yield* journal.begin(intent("done"));
                    yield* journal.finish("done", {
                        text: "ok",
                        isError: false,
                        terminate: false,
                    });
                    yield* journal.begin(intent("cut"));

                    expect(
                        (yield* journal.unfinished(ticket.id)).map(
                            (item) => item.id
                        )
                    ).toEqual(["cut"]);
                }).pipe(Effect.provide(layer))
        );

        it.effect(
            "keeps one copy of an Input, and hands out only Inputs not taken",
            () =>
                Effect.gen(function* () {
                    const journal = yield* Journal;

                    const input = {
                        id: "teams:2",
                        text: "also the cart",
                        from: "alice",
                        human: true,
                    };

                    expect(yield* journal.enqueue(ticket.id, input)).toBe(true);
                    expect(yield* journal.enqueue(ticket.id, input)).toBe(
                        false
                    );
                    expect(yield* journal.waiting).toEqual([ticket.id]);

                    yield* journal.take(ticket.id, [input.id]);

                    expect(yield* journal.inbox(ticket.id)).toEqual([]);
                    expect(yield* journal.waiting).toEqual([]);
                }).pipe(Effect.provide(layer))
        );

        it.effect(
            "fires only due timers, one time, and never a cancelled one",
            () =>
                Effect.gen(function* () {
                    const timers = yield* Timers;

                    yield* timers.schedule({
                        id: "a",
                        kind: "k",
                        at: 10,
                        payload: "1",
                    });
                    yield* timers.schedule({
                        id: "b",
                        kind: "k",
                        at: 20,
                        payload: "2",
                    });
                    yield* timers.schedule({
                        id: "c",
                        kind: "k",
                        at: 5,
                        payload: "3",
                    });
                    yield* timers.cancel("c");

                    const first = yield* timers.due(15);

                    expect(first.map((timer) => timer.id)).toEqual(["a"]);

                    // Before `complete`, a crash fires the timer again.
                    expect(
                        (yield* timers.due(15)).map((timer) => timer.id)
                    ).toEqual(["a"]);

                    yield* Effect.forEach(first, timers.complete, {
                        discard: true,
                    });
                    expect(yield* timers.due(15)).toEqual([]);
                    expect(
                        (yield* timers.due(25)).map((timer) => timer.payload)
                    ).toEqual(["2"]);
                }).pipe(Effect.provide(layer))
        );

        it.effect(
            "keeps a timer that its handler set again before it completed",
            () =>
                Effect.gen(function* () {
                    const timers = yield* Timers;
                    const timer = { id: "a", kind: "k", at: 10, payload: "1" };

                    yield* timers.schedule(timer);

                    const [fired] = yield* timers.due(15);

                    yield* timers.schedule({ ...timer, at: 40 });

                    if (fired !== undefined) yield* timers.complete(fired);

                    expect(
                        (yield* timers.due(50)).map((entry) => entry.at)
                    ).toEqual([40]);
                }).pipe(Effect.provide(layer))
        );
    });
}
