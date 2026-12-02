// Tests of schedules from chat (part C5–C7): only a person's request creates one; each run is that person's request
// again, in any mode; it stops when they leave the allowed list; at most 5 per person, at most once an hour.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import { TestClock } from "effect/testing";
import { newAgentState } from "../src/agent/loop.ts";
import type { AgentTool } from "../src/agent/tool.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment } from "../src/core/ports.ts";
import { scheduleTools } from "../src/executor/schedule-tools.ts";
import { engineHarness } from "./support/harness.ts";

const policy = (allowed: ReadonlyArray<string>): PolicyConfig => ({
    mode: "observe",
    rules: [],
    sources: {
        teams: {
            allowed: allowed.map((id) => ({ id })),
            bots: [],
            admission: {},
        },
    },
    tools: [],
});

const person: Trigger = {
    id: "m1",
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true, name: "Alice" },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "every Monday at 9, summarize the open alerts",
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-08T00:00:00Z",
};

const accept = Assessment.Accept({
    title: "Weekly alert summary",
    scope: "Summarize the open alerts",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

const weekly = {
    cron: "0 9 * * 1",
    tz: "Europe/Berlin",
    text: "Summarize the open alerts.",
};

const SUNDAY = Date.parse("2026-11-08T12:00:00Z");

const MONDAY = Date.parse("2026-11-09T08:00:00Z");

const opened = Effect.gen(function* () {
    yield* TestClock.setTime(SUNDAY);

    const harness = yield* engineHarness(policy(["alice", "bob"]), accept);

    yield* harness.engine.receive(person);

    const found = yield* harness.store.ticket("k-m1");

    if (found === undefined)
        return yield* Effect.die("the request opened no Ticket");

    const ticket: Ticket = found;

    return { ...harness, ticket };
});

describe("schedules from chat", () => {
    it.effect(
        "belongs to the person whose message asked for it, not to the person who opened the Ticket",
        () =>
            Effect.gen(function* () {
                const { book, engine, store } = yield* opened;

                // Bob, also allowed, asks on Alice's open Ticket.
                yield* engine.receive({
                    ...person,
                    id: "m2",
                    actor: { source: "teams", id: "bob", human: true },
                    text: "and every Friday too",
                });

                const ticket = yield* store.ticket("k-m1");

                if (ticket === undefined)
                    return yield* Effect.die("the Ticket is gone");

                yield* book.create(ticket, weekly);

                expect(
                    (yield* book.list({ source: "teams", address: "c1" })).map(
                        (entry) => entry.schedule.owner.id
                    )
                ).toEqual(["bob"]);
            })
    );

    it.effect(
        "are created only for a person's request, at most once an hour, and at most 5 per person",
        () =>
            Effect.gen(function* () {
                const { book, ticket, store, engine } = yield* opened;

                const event: Ticket = {
                    ...ticket,
                    mandate: { ...ticket.mandate, strength: "inferred" },
                };

                // The stored Ticket decides: what a run holds of it does not.
                yield* store.saveTicket(event);
                expect(yield* book.create(ticket, weekly)).toEqual({
                    refused: "only a person's request can create a schedule",
                });
                yield* store.saveTicket(ticket);
                expect(
                    yield* book.create(ticket, {
                        ...weekly,
                        cron: "*/30 * * * *",
                    })
                ).toEqual({
                    refused:
                        "a schedule from chat fires at most once an hour; use a watch for shorter waits",
                });
                expect(
                    yield* book.create(ticket, {
                        ...weekly,
                        tz: "Mars/Olympus",
                    })
                ).toMatchObject({
                    refused: expect.stringContaining("not valid"),
                });

                // Every hour on the hour is allowed: the gap is one hour.
                expect(
                    "id" in
                        (yield* book.create(ticket, {
                            ...weekly,
                            cron: "0 * * * *",
                        }))
                ).toBe(true);

                for (let index = 0; index < 4; index++)
                    expect("id" in (yield* book.create(ticket, weekly))).toBe(
                        true
                    );

                expect(yield* book.create(ticket, weekly)).toEqual({
                    refused:
                        "a person has at most 5 schedules; cancel one first",
                });
                expect(
                    (yield* book.list({ source: "teams", address: "c1" }))
                        .length
                ).toBe(5);

                // A run that a stop replaced still holds the open Ticket: it makes no schedule.
                yield* engine.stop(ticket.id, "stopped by a person");
                expect(yield* book.create(ticket, weekly)).toEqual({
                    refused: "this Ticket is not open any more",
                });
            })
    );

    it.effect(
        "runs as its owner's request in any mode, opening a Ticket that posts to the conversation",
        () =>
            Effect.gen(function* () {
                const { book, ticket, fire, raw, store } = yield* opened;

                const made = yield* book.create(ticket, weekly);
                const id = "id" in made ? made.id : "";

                yield* TestClock.setTime(MONDAY);
                yield* fire(MONDAY);
                yield* raw.drain(`schedule:${id}`);

                const run = (yield* store.tickets).find((entry) =>
                    entry.threads.includes(`schedule:${id}`)
                );

                // Explicit in observe mode: it is the person's own request.
                expect(run?.mandate).toMatchObject({
                    strength: "explicit",
                    actor: { id: "alice" },
                });
                expect(run?.channels).toEqual([
                    { source: "teams", address: "c1" },
                ]);
                expect(
                    (yield* book.list({ source: "teams", address: "c1" }))[0]
                        ?.next
                ).toBe(MONDAY + 7 * 24 * 60 * 60_000);
            })
    );

    it.effect(
        "is cancelled by a person's stop of the Ticket that made it, and outlives a Ticket that ends otherwise",
        () =>
            Effect.gen(function* () {
                const { book, ticket, fire, raw, store, engine } =
                    yield* opened;

                const made = yield* book.create(ticket, weekly);
                const id = "id" in made ? made.id : "";
                const here = { source: "teams", address: "c1" };

                // Another Ticket's schedule is not the stopped work's.
                yield* engine.receive({
                    ...person,
                    id: "m9",
                    threads: ["teams:c9"],
                });

                const other = yield* store.ticket("k-m9");

                if (other === undefined)
                    return yield* Effect.die(
                        "the second request opened no Ticket"
                    );

                yield* book.create(other, weekly);
                expect((yield* book.list(here)).length).toBe(2);

                // Alice stops the work: what it scheduled stops with it.
                yield* engine.stop(ticket.id, "stopped by a person");
                expect(
                    (yield* book.list(here)).map(
                        (entry) => entry.schedule.ticketId
                    )
                ).toEqual(["k-m9"]);

                // Monday comes: the stopped work's schedule makes no request in Alice's name.
                yield* TestClock.setTime(MONDAY);
                yield* fire(MONDAY);
                yield* raw.drain(`schedule:${id}`);
                expect(
                    (yield* store.tickets).some((entry) =>
                        entry.threads.includes(`schedule:${id}`)
                    )
                ).toBe(false);

                // A Ticket that completes keeps its schedule: it outlives the work that set it up.
                yield* engine.report("k-m9", {
                    state: "ready",
                    text: "Set up.",
                    evidence: [],
                });
                expect((yield* store.ticket("k-m9"))?.ended?.by).not.toBe(
                    "person"
                );
                expect((yield* book.list(here)).length).toBe(1);
            })
    );

    it.effect(
        "stops, with one note in the conversation, once its owner is no longer on the allowed list",
        () =>
            Effect.gen(function* () {
                const {
                    book,
                    ticket,
                    fire,
                    sent,
                    store,
                    policy: live,
                } = yield* opened;

                const made = yield* book.create(ticket, weekly);
                const id = "id" in made ? made.id : "";

                yield* Ref.set(live, policy(["bob"]));
                yield* TestClock.setTime(MONDAY);
                yield* fire(MONDAY);

                expect((yield* Ref.get(sent)).map((out) => out.text)).toContain(
                    'The schedule "Summarize the open alerts." stopped: Alice is no longer on the allowed list.'
                );
                expect(
                    yield* book.list({ source: "teams", address: "c1" })
                ).toEqual([]);
                expect(
                    (yield* store.decisions(`schedule:${id}`)).map(
                        (decision) => decision.reason
                    )
                ).toEqual([
                    "stopped: the owner is no longer on the allowed list",
                ]);
            })
    );

    it.effect(
        "is cancelled by its owner or a person of its Source, and not from another Source",
        () =>
            Effect.gen(function* () {
                const { book, ticket } = yield* opened;

                const made = yield* book.create(ticket, weekly);
                const id = "id" in made ? made.id : "";

                const elsewhere: Ticket = {
                    ...ticket,
                    mandate: {
                        ...ticket.mandate,
                        actor: { source: "slack", id: "carol", human: true },
                    },
                };

                const colleague: Ticket = {
                    ...ticket,
                    mandate: {
                        ...ticket.mandate,
                        actor: { source: "teams", id: "bob", human: true },
                    },
                };

                expect(yield* book.cancel(elsewhere, id)).toEqual({
                    refused:
                        "only its owner or a person allowed on its Source can cancel it",
                });
                expect(yield* book.cancel(colleague, id)).toEqual({
                    done: true,
                });
                expect(yield* book.cancel(colleague, id)).toEqual({
                    refused: "there is no such schedule",
                });
            })
    );

    it.effect(
        "the agent's tools set, list and cancel a schedule, and say why when the host refuses",
        () =>
            Effect.gen(function* () {
                const { book, ticket } = yield* opened;

                const session = {
                    ticket,
                    assignmentId: "k-m1:a0",
                    agent: yield* newAgentState([]),
                    reported: false,
                };

                const [set, list, cancel] = scheduleTools(session, book);

                const run = (
                    tool: AgentTool | undefined,
                    args: Record<string, string>
                ) => tool?.run(args, { id: "c1" }) ?? Effect.die("no tool");

                expect((yield* run(list, {})).text).toBe(
                    "No schedules post here."
                );

                const made = yield* run(set, weekly);

                expect(made.isError).toBe(false);
                expect(made.text).toMatch(
                    /^Schedule \S+ is set\. Its runs post to this conversation\.$/
                );

                const id = made.text.split(" ")[1] ?? "";
                const listed = (yield* run(list, {})).text;

                // A person reads who owns it, when it runs next, and what it does.
                expect(listed).toContain(
                    `- ${id}: "0 9 * * 1" Europe/Berlin, by Alice`
                );
                expect(listed).toContain("next 2026-11-09T08:00:00.000Z");
                expect(listed).toContain("Summarize the open alerts.");

                // The host's rule, in the tool's answer: at most once an hour.
                const often = yield* run(set, {
                    cron: "*/5 * * * *",
                    text: "Check the alerts.",
                });

                expect(often.isError).toBe(true);
                expect(often.text).toMatch(/^Not set: /);

                // Arguments that are not a schedule get the usage, not a schedule.
                expect((yield* run(set, { cron: "0 9 * * 1" })).text).toContain(
                    "haumea_schedule needs a cron and a text."
                );

                expect((yield* run(cancel, { schedule_id: id })).text).toBe(
                    "Cancelled. It runs no more."
                );
                expect((yield* run(cancel, { schedule_id: id })).text).toBe(
                    "Not cancelled: there is no such schedule."
                );
                expect((yield* run(list, {})).text).toBe(
                    "No schedules post here."
                );
            })
    );
});
