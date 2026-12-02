// Tests of what keeps the state from growing with haumea's age: the passes read open Tickets only, a Thread
// remembers a bounded number of Triggers, and the retention pass clears the Journal of Tickets that ended long ago.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Prompt } from "effect/ai";
import { TestClock } from "effect/testing";
import { Journal, MemoryJournal } from "../src/agent/journal.ts";
import { textOutput } from "../src/agent/tool.ts";
import { KeepDays, retentionPass } from "../src/app/retention.ts";
import * as Membership from "../src/core/membership.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import { Store } from "../src/core/ports.ts";
import { MemoryStore } from "../src/store/memory.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";

const NOW = Date.parse("2026-11-10T00:00:00Z");

const open = (id: string): Ticket => ({
    id,
    title: `Ticket ${id}`,
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true },
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "Look at checkout",
    },
    originTriggerId: `t-${id}`,
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "c1" }],
    reports: [],
});

const ended = (id: string, at: string): Ticket => ({
    ...open(id),
    ended: { by: "executor", outcome: "completed", at },
});

const message = (text: string) =>
    Prompt.makeMessage("user", {
        content: [Prompt.makePart("text", { text })],
    });

const adapters = {
    memory: Layer.mergeAll(MemoryStore, MemoryJournal),
    sqlite: sqliteAt(":memory:"),
};

for (const [name, layer] of Object.entries(adapters)) {
    describe(`retention on ${name}`, () => {
        const seeded = Effect.gen(function* () {
            const store = yield* Store;
            const journal = yield* Journal;

            yield* TestClock.setTime(NOW);
            yield* store.saveTicket(ended("old", "2026-07-01T00:00:00Z"));
            yield* store.saveTicket(ended("recent", "2026-11-09T00:00:00Z"));
            yield* store.saveTicket(open("open"));

            for (const id of ["old", "recent", "open"]) {
                yield* journal.append(id, message(`asked ${id}`));
                yield* journal.append(id, message(`more ${id}`));
                yield* journal.begin({
                    id: `call-${id}`,
                    ticketId: id,
                    tool: "datadog_search_logs",
                    args: {},
                    replay: "safe",
                });
                yield* journal.finish(`call-${id}`, textOutput("a long log"));
                yield* journal.enqueue(id, {
                    id: `in-${id}`,
                    text: "hello",
                    from: "alice",
                    human: true,
                });
            }

            return { store, journal };
        });

        it.effect(
            "the passes read the open Tickets, not every Ticket that ever ended",
            () =>
                Effect.gen(function* () {
                    const { store } = yield* seeded;

                    expect(
                        (yield* store.openTickets).map((found) => found.id)
                    ).toEqual(["open"]);
                    expect(
                        yield* store.endedBefore("2026-10-11T00:00:00.000Z")
                    ).toEqual(["old"]);
                    // The agents' list of Tickets reads the newest ended ones, not all of them.
                    expect(
                        (yield* store.recentEnded(1)).map((found) => found.id)
                    ).toEqual(["recent"]);
                    expect(
                        (yield* store.recentEnded(5)).map((found) => found.id)
                    ).toEqual(["old", "recent"]);
                }).pipe(Effect.provide(layer))
        );

        it.effect(
            "clears the Journal of a Ticket that ended before the kept days, and nothing else",
            () =>
                Effect.gen(function* () {
                    const { store, journal } = yield* seeded;

                    expect(
                        yield* retentionPass.pipe(
                            Effect.provideService(KeepDays, 30)
                        )
                    ).toBe(1);

                    // The agent's steps and the tool's result are gone; the Ticket is still there to read.
                    expect(yield* journal.transcript("old")).toEqual([]);
                    expect(
                        yield* journal.outcome("old", "call-old")
                    ).toBeUndefined();
                    expect(yield* journal.inbox("old")).toEqual([]);
                    expect(yield* store.ticket("old")).toMatchObject({
                        title: "Ticket old",
                        journalClearedAt: "2026-11-10T00:00:00.000Z",
                    });
                    expect(
                        (yield* store.ticket("recent"))?.journalClearedAt
                    ).toBeUndefined();

                    // A Ticket inside the kept days, and an open one, keep everything.
                    for (const id of ["recent", "open"]) {
                        expect(yield* journal.transcript(id)).toHaveLength(2);
                        expect(
                            yield* journal.outcome(id, `call-${id}`)
                        ).toBeDefined();
                        expect(yield* journal.inbox(id)).toHaveLength(1);
                    }

                    // A second pass finds nothing, and a cleared Ticket that is resumed can write again.
                    expect(
                        yield* retentionPass.pipe(
                            Effect.provideService(KeepDays, 30)
                        )
                    ).toBe(0);
                    yield* journal.append("old", message("resumed"));
                    expect(yield* journal.transcript("old")).toHaveLength(1);
                }).pipe(Effect.provide(layer))
        );

        it.effect("removes nothing when no number of days is set", () =>
            Effect.gen(function* () {
                const { journal } = yield* seeded;

                expect(yield* retentionPass).toBe(0);
                expect(yield* journal.transcript("old")).toHaveLength(2);
            }).pipe(Effect.provide(layer))
        );
    });
}

describe("a Thread's history", () => {
    it("remembers its newest Triggers only, however many arrive", () => {
        let thread = Membership.emptyThread("datadog:monitor:1");

        for (let index = 0; index < Membership.THREAD_HISTORY + 20; index++)
            thread = Membership.received(thread, `t${index}`);

        expect(thread.triggerIds).toHaveLength(Membership.THREAD_HISTORY);
        expect(thread.triggerIds[0]).toBe("t20");
        expect(thread.triggerIds.at(-1)).toBe(
            `t${Membership.THREAD_HISTORY + 19}`
        );
    });
});
