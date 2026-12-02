// End-to-end execution on SQLite: an accepted Ticket launches through the effect queue, runs its agent, and reports;
// a process that stops at a durable boundary leaves work that the next process finishes.
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Ref, Schedule } from "effect";
import type { Response } from "effect/ai";
import { runtime } from "../src/app/runtime.ts";
import { textOutput, type AgentTool } from "../src/agent/tool.ts";
import { Engine } from "../src/core/engine.ts";
import { RECOVERY_NOTE } from "../src/core/lifecycle/restart.ts";
import { database, message, process, ready, until } from "./support/process.ts";

describe("execution through the effect queue", () => {
    it.live("launches, delivers, runs and reports an accepted Ticket", () =>
        Effect.gen(function* () {
            const live = yield* process(database(), [
                [ready("c1", "Checkout is fine.")],
            ]);

            yield* live.run;
            // The background work resumes the Evals at its start, so the Eval of this message runs there or
            // here: `receive` answers `accepted` or `queued`. The Ticket below shows that it was accepted.
            yield* live.engine.receive(message);

            const ticket = yield* until(
                live.store.ticket("k-m1"),
                (found) => found.ended !== undefined
            );

            expect(ticket?.ended?.by).toBe("executor");
            expect(
                ticket?.assignments?.map((entry) => [entry.id, entry.state])
            ).toEqual([["k-m1:a0", "ended"]]);
            expect(ticket?.inputs?.map((input) => input.deliveredTo)).toEqual([
                "k-m1:a0",
            ]);

            // The result goes out through the outbox's reply effect, after the commit that ended the Ticket.
            const sent = yield* Ref.get(live.sent).pipe(
                Effect.repeat({
                    until: (all) => all.length > 0,
                    schedule: Schedule.spaced("20 millis"),
                }),
                Effect.timeout("10 seconds")
            );

            expect(sent.map((out) => out.text)).toEqual(["Checkout is fine."]);
        })
    );

    it.live(
        "a launch that a stopped process left runs in the next process",
        () =>
            Effect.gen(function* () {
                const file = database();

                // The first process accepts the Ticket and stops before its effects run.
                yield* Effect.scoped(
                    Effect.gen(function* () {
                        const first = yield* process(file, []);

                        expect(yield* first.engine.receive(message)).toBe(
                            "accepted"
                        );
                    })
                );

                const second = yield* process(file, [
                    [ready("c1", "Checkout is fine.")],
                ]);

                yield* second.run;

                const ticket = yield* until(
                    second.store.ticket("k-m1"),
                    (found) => found.ended !== undefined
                );

                expect(ticket?.ended?.by).toBe("executor");
                expect(ticket?.assignments?.map((entry) => entry.id)).toEqual([
                    "k-m1:a0",
                ]);

                // The result goes out through the outbox's reply effect, after the commit.
                const sentTexts = yield* Ref.get(second.sent).pipe(
                    Effect.repeat({
                        until: (all) => all.length > 0,
                        schedule: Schedule.spaced("20 millis"),
                    }),
                    Effect.timeout("10 seconds")
                );

                expect(sentTexts.map((out) => out.text)).toEqual([
                    "Checkout is fine.",
                ]);
            })
    );

    it.live(
        "no stored effect runs before the restart rule has decided every open Ticket",
        () =>
            Effect.gen(function* () {
                const file = database();

                yield* Effect.scoped(
                    Effect.gen(function* () {
                        const first = yield* process(file, []);

                        yield* first.engine.receive(message);
                    })
                );

                const second = yield* process(file, [
                    [ready("c1", "Checkout is fine.")],
                ]);

                // The restart rule of this process is held, as a slow store would hold it.
                const decided = yield* Deferred.make<void>();

                yield* runtime.pipe(
                    Effect.provideService(Engine, {
                        ...second.engine,
                        restartTickets: Deferred.await(decided).pipe(
                            Effect.andThen(second.engine.restartTickets)
                        ),
                    }),
                    Effect.provideContext(second.context)
                );
                yield* Effect.sleep("300 millis");

                // The launch that the first process stored has not run.
                expect(
                    (yield* second.store.ticket("k-m1"))?.assignments?.map(
                        (entry) => entry.state
                    )
                ).toEqual(["pending"]);

                yield* Deferred.succeed(decided, undefined);

                const ticket = yield* until(
                    second.store.ticket("k-m1"),
                    (found) => found.ended !== undefined
                );

                expect(ticket?.ended?.by).toBe("executor");
            })
    );

    it.live(
        "a run that a crash cut restarts as a new Assignment with the recovery note",
        () =>
            Effect.gen(function* () {
                const file = database();

                // The first process takes the message into a model turn, and stops while the model answers.
                yield* Effect.scoped(
                    Effect.gen(function* () {
                        const first = yield* process(file, ["hang"]);

                        yield* first.run;
                        // As above: the Eval runs here or in the background work. The model turn below shows
                        // that the message was accepted.
                        yield* first.engine.receive(message);
                        yield* Deferred.await(first.entered).pipe(
                            Effect.timeout("10 seconds")
                        );
                    })
                );

                const second = yield* process(file, [
                    [ready("c1", "Recovered.")],
                ]);

                yield* second.run;

                const ticket = yield* until(
                    second.store.ticket("k-m1"),
                    (found) => found.ended !== undefined
                );

                expect(
                    ticket?.assignments?.map((entry) => [
                        entry.id,
                        entry.endedReason,
                    ])
                ).toEqual([
                    ["k-m1:a0", "host restarted"],
                    ["k-m1:a1", "ready"],
                ]);
                expect(
                    JSON.stringify(yield* second.journal.transcript("k-m1"))
                ).toContain(RECOVERY_NOTE);

                // A second restart of an ended Ticket changes nothing.
                yield* second.engine.recover;
                expect(
                    (yield* second.store.ticket("k-m1"))?.assignments?.length
                ).toBe(2);
            })
    );

    it.live(
        "an external call that a crash cut stays on the Ticket as an unknown outcome, and does not run again",
        () =>
            Effect.gen(function* () {
                const file = database();
                const calls = yield* Ref.make(0);
                const inside = yield* Deferred.make<void>();

                const jira = (hang: boolean): AgentTool => ({
                    name: "jira_create_issue",
                    description: "Create a Jira issue.",
                    parameters: { type: "object", properties: {} },
                    readOnlyHint: false,
                    run: () =>
                        Ref.update(calls, (n) => n + 1).pipe(
                            Effect.andThen(
                                hang
                                    ? Deferred.succeed(inside, undefined).pipe(
                                          Effect.andThen(Effect.never)
                                      )
                                    : Effect.succeed(textOutput("Created."))
                            )
                        ),
                });

                const create: Response.PartEncoded = {
                    type: "tool-call",
                    id: "c1",
                    name: "jira_create_issue",
                    params: {},
                    providerExecuted: false,
                };

                // The first process starts the Jira call and stops before its outcome.
                yield* Effect.scoped(
                    Effect.gen(function* () {
                        const first = yield* process(
                            file,
                            [[create]],
                            [jira(true)]
                        );

                        yield* first.run;
                        yield* first.engine.receive(message);
                        yield* Deferred.await(inside).pipe(
                            Effect.timeout("10 seconds")
                        );
                    })
                );

                const second = yield* process(
                    file,
                    [
                        [
                            {
                                type: "tool-call",
                                id: "c2",
                                name: "haumea_report",
                                params: {
                                    state: "blocked",
                                    text: "Did the Jira issue get filed?",
                                },
                                providerExecuted: false,
                            },
                        ],
                    ],
                    [jira(false)]
                );

                yield* second.run;

                const ticket = yield* until(
                    second.store.ticket("k-m1"),
                    (found) => found.reports.length > 0
                );

                expect(yield* Ref.get(calls)).toBe(1);
                expect(
                    ticket?.uncertain?.map((entry) => [
                        entry.callId,
                        entry.tool,
                    ])
                ).toEqual([["c1", "jira_create_issue"]]);
            })
    );

    it.live(
        "a stop during an external call leaves the call on the Ticket as an unknown outcome",
        () =>
            Effect.gen(function* () {
                const inside = yield* Deferred.make<void>();

                const jira: AgentTool = {
                    name: "jira_create_issue",
                    description: "Create a Jira issue.",
                    parameters: { type: "object", properties: {} },
                    readOnlyHint: false,
                    run: () =>
                        Deferred.succeed(inside, undefined).pipe(
                            Effect.andThen(Effect.never)
                        ),
                };

                const create: Response.PartEncoded = {
                    type: "tool-call",
                    id: "c1",
                    name: "jira_create_issue",
                    params: {},
                    providerExecuted: false,
                };

                const live = yield* process(database(), [[create]], [jira]);

                yield* live.run;
                yield* live.engine.receive(message);
                yield* Deferred.await(inside).pipe(
                    Effect.timeout("10 seconds")
                );
                yield* live.engine.stop("k-m1", "an operator stopped it");

                const ticket = yield* until(
                    live.store.ticket("k-m1"),
                    (found) => (found.uncertain ?? []).length > 0
                );

                expect(ticket?.ended?.by).toBe("person");
                expect(ticket?.uncertain?.map((entry) => entry.callId)).toEqual(
                    ["c1"]
                );
            })
    );
});
