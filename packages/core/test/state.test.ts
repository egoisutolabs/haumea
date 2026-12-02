// Tests of the state ports. Each case runs on the memory adapters and on the SQLite adapters.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Layer } from "effect";
import { Prompt } from "effect/ai";
import { Journal, MemoryJournal } from "../src/agent/journal.ts";
import { userMessage } from "../src/agent/loop.ts";
import { textOutput } from "../src/agent/tool.ts";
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
            "keeps the calls of two Tickets apart when a model provider gives both the same call id",
            () =>
                Effect.gen(function* () {
                    const journal = yield* Journal;

                    yield* journal.begin({
                        id: "call_0",
                        ticketId: "k-1",
                        tool: "read_thing",
                        args: {},
                        replay: "safe",
                        at: 1,
                    });
                    yield* journal.finish(
                        "call_0",
                        textOutput("read result"),
                        "k-1"
                    );
                    yield* journal.begin({
                        id: "call_0",
                        ticketId: "k-2",
                        tool: "delete_thing",
                        args: {},
                        replay: "unsafe",
                        at: 2,
                    });

                    // The write of the second Ticket runs now and has no outcome: a crash here finds it.
                    expect(yield* journal.unfinished("k-2")).toMatchObject([
                        { id: "call_0", tool: "delete_thing" },
                    ]);
                    expect(
                        yield* journal.outcome("k-2", "call_0")
                    ).toBeUndefined();
                    expect(
                        yield* journal.intent("k-1", "call_0")
                    ).toMatchObject({ tool: "read_thing", replay: "safe" });
                    expect(
                        (yield* journal.outcome("k-1", "call_0"))?.text
                    ).toBe("read result");

                    // Each call gets its own outcome, and the first one keeps its own.
                    yield* journal.finish(
                        "call_0",
                        textOutput("deleted"),
                        "k-2"
                    );
                    expect(
                        (yield* journal.outcome("k-2", "call_0"))?.text
                    ).toBe("deleted");
                    expect(
                        (yield* journal.outcome("k-1", "call_0"))?.text
                    ).toBe("read result");
                    expect(yield* journal.unfinished("k-2")).toEqual([]);

                    // An outcome that names no Ticket cannot choose between them: it is a defect, not a guess.
                    const blind = yield* Effect.exit(
                        journal.finish("call_0", textOutput("whose?"))
                    );

                    expect(Exit.isFailure(blind)).toBe(true);
                    expect(JSON.stringify(blind)).toContain("CallAmbiguous");
                    expect(
                        (yield* journal.outcome("k-1", "call_0"))?.text
                    ).toBe("read result");

                    // Clearing one Ticket leaves the other's call.
                    yield* journal.clear("k-1");
                    expect(
                        yield* journal.intent("k-1", "call_0")
                    ).toBeUndefined();
                    expect(
                        (yield* journal.outcome("k-2", "call_0"))?.text
                    ).toBe("deleted");
                }).pipe(Effect.provide(layer))
        );

        it.effect(
            "refuses a second intent of a call that ended, and lets a cut call be begun again",
            () =>
                Effect.gen(function* () {
                    const journal = yield* Journal;

                    const read = {
                        id: "call_0",
                        ticketId: "k-1",
                        tool: "read_thing",
                        args: {},
                        replay: "safe" as const,
                        at: 1,
                    };

                    yield* journal.begin(read);
                    // The replay of a cut read writes its intent again.
                    yield* journal.begin({ ...read, at: 2 });
                    expect((yield* journal.intent("k-1", "call_0"))?.at).toBe(
                        2
                    );
                    expect(yield* journal.unfinished("k-1")).toHaveLength(1);

                    // Another tool under the id of a call that still runs is another call: refused.
                    const other = yield* Effect.exit(
                        journal.begin({
                            ...read,
                            tool: "delete_thing",
                            replay: "unsafe",
                        })
                    );

                    expect(JSON.stringify(other)).toContain("CallBegunTwice");

                    yield* journal.finish(
                        "call_0",
                        textOutput("read result"),
                        "k-1"
                    );

                    // A later turn that uses the id again must not take the first call's record.
                    const again = yield* Effect.exit(
                        journal.begin({
                            ...read,
                            tool: "delete_thing",
                            replay: "unsafe",
                            at: 3,
                        })
                    );

                    expect(Exit.isFailure(again)).toBe(true);
                    expect(JSON.stringify(again)).toContain("CallBegunTwice");
                    expect(
                        yield* journal.intent("k-1", "call_0")
                    ).toMatchObject({ tool: "read_thing", at: 2 });
                    expect(
                        (yield* journal.outcome("k-1", "call_0"))?.text
                    ).toBe("read result");
                    expect(yield* journal.unfinished("k-1")).toEqual([]);

                    // An outcome for a call that was never begun is kept by neither adapter.
                    yield* journal.finish(
                        "ghost",
                        textOutput("nothing"),
                        "k-1"
                    );
                    expect(
                        yield* journal.outcome("k-1", "ghost")
                    ).toBeUndefined();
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
