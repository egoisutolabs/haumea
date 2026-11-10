// Tests of hand-backs: who owns a person's message, how it goes back to Eval, attach, and release on end.
import { describe, expect, it } from "@effect/vitest";
import { engineHarness } from "./support/harness.ts";
import type { Ticket, TicketInput } from "../src/core/models/ticket.ts";
import { Effect, Ref } from "effect";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment, type Candidate } from "../src/core/ports.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [],
};

const message = (id: string, thread: string, text: string): Trigger => ({
    id,
    source: "teams",
    threads: [thread],
    actor: { source: "teams", id: "alice", human: true, name: "Alice" },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text,
    channels: [{ source: "teams", address: thread }],
    at: "2026-11-06T00:00:00Z",
});

const accept = Assessment.Accept({
    title: "Work",
    scope: "Do the work",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

/** The Engine (`engineHarness`) with an assessor the test answers, and an Executor that records what reached it. */
const harness = (answer: (candidate: Candidate) => Assessment = () => accept) =>
    Effect.gen(function* () {
        const reached = yield* Ref.make<ReadonlyArray<string>>([]);
        const unread = yield* Ref.make<ReadonlyArray<string>>([]);

        const record = (ticket: Ticket, inputs: ReadonlyArray<TicketInput>) =>
            Ref.update(reached, (all) => [
                ...all,
                ...inputs.map((input) => `${ticket.id}<-${input.id}`),
            ]);

        const harness = yield* engineHarness(policy, accept, {
            assess: (candidate) => Effect.succeed(answer(candidate)),
            executor: {
                start: record,
                deliver: record,
                unread: () => Ref.get(unread),
            },
        });

        // A hand-back runs its Eval in the background: wait until the assessor saw `count` candidates.
        const assessed = (count: number) =>
            Ref.get(harness.assessed).pipe(
                Effect.tap(() => Effect.yieldNow),
                Effect.repeat({
                    until: (all) => all.length >= count,
                    times: 1000,
                })
            );

        return {
            engine: harness.engine,
            store: harness.store,
            candidates: harness.assessed,
            reached,
            unread,
            assessed,
        };
    });

describe("hand-backs", () => {
    it.effect(
        "gives a person's follow-up to the Ticket that owns it, and sends it to Eval after a hand-back",
        () =>
            Effect.gen(function* () {
                const { engine, store, reached, assessed } = yield* harness();

                yield* engine.receive(
                    message("m1", "teams:c1", "fix the checkout alert")
                );

                expect(
                    yield* engine.receive(
                        message(
                            "m2",
                            "teams:c1",
                            "also file a Jira issue for it"
                        )
                    )
                ).toBe("followup");
                expect((yield* store.disposition("m2"))?.owners).toEqual([
                    "k-m1",
                ]);

                expect(
                    yield* engine.handback(
                        "k-m1",
                        "m2",
                        "Jira issues are outside this Ticket."
                    )
                ).toBe(true);

                const candidates = yield* assessed(2);
                const card = candidates[1];

                expect(card?.trigger.id).toBe("m2");
                expect(card?.handedBack).toEqual([
                    {
                        ticketId: "k-m1",
                        reason: "Jira issues are outside this Ticket.",
                        triggerId: "m2",
                    },
                ]);
                expect(yield* Ref.get(reached)).toContain("k-m2<-m2");
            })
    );

    it.effect(
        "keeps a message while another Ticket still owns it, and takes each hand-back one time",
        () =>
            Effect.gen(function* () {
                const { engine, store, candidates } = yield* harness();

                yield* store.saveTrigger(message("m5", "teams:c1", "shared"));
                yield* store.saveDisposition({
                    triggerId: "m5",
                    owners: ["k-a", "k-b"],
                    handedBack: [],
                });

                expect(yield* engine.handback("k-a", "m5", "not mine")).toBe(
                    false
                );
                expect(yield* engine.handback("k-a", "m5", "again")).toBe(
                    false
                );
                expect((yield* store.disposition("m5"))?.owners).toEqual([
                    "k-b",
                ]);
                expect(
                    (yield* store.disposition("m5"))?.handedBack.length
                ).toBe(1);
                expect(yield* Ref.get(candidates)).toEqual([]);
                expect(
                    yield* engine.handback("k-x", "m5", "never owned it")
                ).toBe(false);
            })
    );

    it.effect(
        "attaches a handed-back message to another Ticket, but never back to the Ticket that gave it",
        () =>
            Effect.gen(function* () {
                // The first card opens two Tickets; the hand-back card asks to attach m3 to k-m2, then to k-m1.
                let attachTo = "k-m2";

                const { engine, store, reached, assessed } = yield* harness(
                    (candidate) =>
                        candidate.trigger.id === "m3"
                            ? Assessment.Attach({
                                  ticketId: attachTo,
                                  reason: "same work",
                              })
                            : accept
                );

                yield* engine.receive(
                    message("m1", "teams:c1", "checkout alert")
                );
                yield* engine.receive(
                    message("m2", "teams:c2", "jira for checkout")
                );
                yield* engine.receive(
                    message("m3", "teams:c1", "and the Jira ticket title?")
                );
                yield* engine.handback(
                    "k-m1",
                    "m3",
                    "Jira is the other Ticket's work."
                );
                yield* assessed(3);
                yield* Effect.yieldNow;

                expect(yield* Ref.get(reached)).toContain("k-m2<-m3");
                expect((yield* store.ticket("k-m2"))?.threads).toEqual([
                    "teams:c2",
                    "teams:c1",
                ]);
                expect((yield* store.disposition("m3"))?.owners).toEqual([
                    "k-m2",
                ]);

                // k-m2 hands it back too; the attach to k-m1 is refused, because k-m1 handed it back first.
                attachTo = "k-m1";
                yield* engine.handback("k-m2", "m3", "Not mine either.");
                yield* assessed(4);
                yield* Effect.yieldNow;

                const decisions = yield* store.decisions("teams:c1");

                const last = decisions.filter(
                    (decision) => decision.triggerId === "m3"
                );

                expect(
                    last.map((decision) => decision.reason).join(" | ")
                ).toContain("attach refused");
            })
    );

    it.effect(
        "sends the messages a Ticket owns and never read to Eval when the Ticket ends",
        () =>
            Effect.gen(function* () {
                const { engine, unread, assessed } = yield* harness();

                yield* engine.receive(
                    message("m1", "teams:c1", "check the logs")
                );
                yield* engine.receive(
                    message("m2", "teams:c1", "and restart staging")
                );
                yield* Ref.set(unread, ["m2"]);
                yield* engine.report("k-m1", {
                    state: "ready",
                    text: "Logs are clean.",
                });

                const candidates = yield* assessed(2);

                expect(candidates[1]?.trigger.id).toBe("m2");
                expect(candidates[1]?.handedBack[0]?.reason).toBe(
                    "The Ticket ended before it read this message."
                );
            })
    );

    it.effect(
        "drops an attached Thread on request, but never the Thread the Ticket started on",
        () =>
            Effect.gen(function* () {
                const { engine, store } = yield* harness();

                yield* engine.receive(
                    message("m1", "teams:c1", "checkout alert")
                );

                const ticket = yield* store.ticket("k-m1");

                expect(ticket).toBeDefined();

                if (ticket !== undefined) {
                    yield* store.saveTicket({
                        ...ticket,
                        threads: ["teams:c1", "teams:c9"],
                    });
                }

                yield* store.saveThread({
                    key: "teams:c9",
                    triggerIds: [],
                    members: { "k-m1": "participant" },
                    ended: [],
                });

                expect(yield* engine.unrelated("k-m1", "teams:c1", "no")).toBe(
                    false
                );
                expect(
                    yield* engine.unrelated("k-m1", "teams:c9", "not related")
                ).toBe(true);
                expect((yield* store.ticket("k-m1"))?.threads).toEqual([
                    "teams:c1",
                ]);
                expect((yield* store.thread("teams:c9"))?.members).toEqual({});
            })
    );
});
