// Regressions of a review of the boundaries: authority that a Policy change or a stop takes away, unknown outcomes
// that a crash must not lose, and durable facts that a race or a restart must not undo. Each test forces the
// interleaving at the place where the code once read a fact outside the transaction that used it.
import { describe, expect, it } from "vitest";
import {
    Deferred,
    Effect,
    Fiber,
    Option,
    Ref,
    Schema,
    type Scope,
} from "effect";
import { McpClientError } from "effect/ai";
import { Journal } from "../../src/agent/journal.ts";
import { memoryJournal } from "../../src/agent/journal/memory.ts";
import { newAgentState, userMessage } from "../../src/agent/loop.ts";
import { adminReads } from "../../src/admin/api.ts";
import { chatScheduleHandlers } from "../../src/app/chat-schedules.ts";
import { agentsOf } from "../../src/app/config/defaults.ts";
import { HaumeaConfigSchema } from "../../src/app/config/schema.ts";
import { KeepDays, retentionPass } from "../../src/app/retention.ts";
import { HealthBoard } from "../../src/core/health.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import { MemoryReceipts } from "../../src/core/outbox.ts";
import { admissionOf } from "../../src/core/policy/admission.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import { Assessment, PolicySource, Store } from "../../src/core/ports.ts";
import { Activities } from "../../src/executor/activity.ts";
import {
    authorize,
    MANDATE_GONE,
    MANDATE_GONE_SAID,
} from "../../src/executor/guard.ts";
import { workerSlots } from "../../src/executor/slots.ts";
import { mailbox } from "../../src/orchestrator/mailbox.ts";
import { ORCHESTRATOR } from "../../src/orchestrator/memory.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { maybeDone } from "../../src/tools/mcp/tool.ts";
import { engineHarness } from "../support/harness.ts";

const rule = {
    id: "work",
    name: "Work",
    enabled: true,
    instruction: "Investigate.",
};

const policy: PolicyConfig = {
    mode: "auto",
    rules: [rule],
    sources: {
        teams: {
            allowed: [{ id: "alice" }],
            bots: [],
            admission: { ops: { unlistedUnaddressed: "inferred" } },
        },
    },
    tools: [{ tool: "deploy", tier: "auto" }],
};

const person: Trigger = {
    id: "one",
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "Please investigate",
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-11T00:00:00Z",
};

const accept = (rules: ReadonlyArray<string> = []) =>
    Assessment.Accept({
        title: "Investigate",
        scope: "Investigate",
        rules: [...rules],
        acknowledgement: "",
        reason: "asked",
    });

const run = <A>(body: Effect.Effect<A, unknown, Scope.Scope>) =>
    Effect.runPromise(Effect.scoped(body));

const opened = (options = {}) =>
    Effect.gen(function* () {
        const h = yield* engineHarness(policy, accept(), {
            storage: sqliteAt(":memory:"),
            ...options,
        });

        yield* h.engine.receive(person);

        const ticket = yield* h.store.ticket("k-one");

        if (ticket === undefined) return yield* Effect.die("no Ticket");

        return { ...h, ticket };
    });

describe("authority", () => {
    it("runs no tool call for a Ticket whose person is off the allowed list, auto or read", () =>
        run(
            Effect.gen(function* () {
                const { ticket, context } = yield* opened();

                const under = (current: PolicyConfig) =>
                    authorize({
                        ticket,
                        callId: "c1",
                        tool: "deploy",
                        args: {},
                    }).pipe(
                        Effect.provideService(PolicySource, {
                            current: Effect.succeed(current),
                        }),
                        Effect.provideContext(context)
                    );

                expect((yield* under(policy)).allowed).toBe(true);

                const revoked: PolicyConfig = {
                    ...policy,
                    sources: {
                        teams: { allowed: [], bots: [], admission: {} },
                    },
                };

                // The agent reads what to do; a person reads what happened and where the Policy shows it.
                expect(yield* under(revoked)).toMatchObject({
                    allowed: false,
                    reason: `${MANDATE_GONE}\nFor the person: ${MANDATE_GONE_SAID}`,
                    said: MANDATE_GONE_SAID,
                });
            })
        ));

    it("does not let a person the Policy does not obey stop another person's Ticket", () =>
        run(
            Effect.gen(function* () {
                const h = yield* opened();

                yield* Ref.set(
                    h.assessment,
                    Assessment.Stop({ ticketId: "k-one", reason: "stop" })
                );

                const { addressed: _none, ...quiet } = person;

                yield* h.engine.receive({
                    ...quiet,
                    id: "two",
                    actor: { source: "teams", id: "mallory", human: true },
                    scope: { row: "ops", observed: true },
                });

                expect((yield* h.store.ticket("k-one"))?.ended).toBeUndefined();

                expect(
                    (yield* h.store.decisions("teams:c1")).at(-1)
                ).toMatchObject({
                    triggerId: "two",
                    kind: "ignore",
                    reason: "stop_not_explicit",
                });
            })
        ));

    it("lets a run write its Ticket's records only while its Assignment is the live one, in one transaction", () =>
        run(
            Effect.gen(function* () {
                const h = yield* opened();
                const assignment = h.ticket.assignments?.at(-1)?.id ?? "";

                const follow = h.raw.asAssignment(
                    "k-one",
                    assignment,
                    "stale",
                    Effect.as(h.raw.follow("k-one", "teams:other"), "done")
                );

                expect(yield* follow).toBe("done");
                expect(
                    yield* h.raw.asAssignment(
                        "k-one",
                        "k-one:a9",
                        "stale",
                        Effect.succeed("done")
                    )
                ).toBe("stale");

                // The stop commits first: the same run writes nothing after it.
                yield* h.engine.stop("k-one", "stopped by a person");

                const before = yield* h.store.ticket("k-one");

                expect(
                    yield* h.raw.asAssignment(
                        "k-one",
                        assignment,
                        "stale",
                        Effect.as(h.raw.follow("k-one", "teams:late"), "done")
                    )
                ).toBe("stale");
                expect(yield* h.store.ticket("k-one")).toEqual(before);
            })
        ));

    it("judges under the Policy of the commit, not of the model's answer", () =>
        run(
            Effect.gen(function* () {
                let armed = false;
                const off: PolicyConfig = { ...policy, mode: "off" };

                const h: Effect.Success<ReturnType<typeof engineHarness>> =
                    yield* engineHarness(policy, accept(["work"]), {
                        storage: sqliteAt(":memory:"),
                        assess: (_candidate, answer) =>
                            Effect.sync(() => {
                                armed = true;

                                return answer;
                            }),
                        // The revision is saved after the model answered, as the Eval's transaction begins.
                        store: (inner) => ({
                            ...inner,
                            transact: (work) =>
                                Effect.suspend(() => {
                                    if (!armed) return inner.transact(work);

                                    armed = false;

                                    return Ref.set(h.policy, off).pipe(
                                        Effect.andThen(inner.transact(work))
                                    );
                                }),
                        }),
                    });

                const { addressed: _none, ...quiet } = person;

                yield* h.engine.receive({
                    ...quiet,
                    actor: { source: "teams", id: "", human: false },
                    scope: { row: "ops", observed: true },
                });

                expect(yield* h.store.ticket("k-one")).toBeUndefined();
            })
        ));

    it("reads the admission row `*` for a place with no row of its own, and only for such a place", () => {
        const wide: PolicyConfig = {
            ...policy,
            sources: {
                gh: {
                    allowed: [],
                    bots: [],
                    admission: {
                        "*": { unlistedAddressed: "explicit" },
                        "acme/secret": { unlistedUnaddressed: "ignore" },
                    },
                },
            },
        };

        expect(admissionOf(wide, "gh", "acme/api", "unlistedAddressed")).toBe(
            "explicit"
        );
        expect(
            admissionOf(wide, "gh", "acme/secret", "unlistedAddressed")
        ).toBe("ignore");
    });
});

describe("unknown outcomes", () => {
    it("takes a tool call that ran out of time as one that may have happened, and a refused one as not", () => {
        const failed = (reason: McpClientError.McpClientError["reason"]) =>
            new McpClientError.McpClientError({ reason });

        expect(
            maybeDone(
                failed(
                    new McpClientError.TimeoutError({ operation: "tools/call" })
                )
            )
        ).toBe(true);
        expect(maybeDone(failed(new McpClientError.ClosedError({})))).toBe(
            true
        );
        expect(
            maybeDone(failed(new McpClientError.HttpError({ status: 504 })))
        ).toBe(true);
        // The server answered that it refuses the request: nothing ran.
        expect(
            maybeDone(failed(new McpClientError.HttpError({ status: 400 })))
        ).toBe(false);
        expect(
            maybeDone(
                failed(
                    new McpClientError.ValidationError({ description: "no" })
                )
            )
        ).toBe(false);
    });

    it("keeps a stopped Ticket's unchecked call in the overview", () =>
        run(
            Effect.gen(function* () {
                const h = yield* opened();

                yield* h.raw.recordUncertain("k-one", [
                    { callId: "write", tool: "deploy" },
                ]);
                yield* h.engine.stop("k-one", "stop");

                const reads = yield* adminReads.pipe(
                    Effect.provide(HealthBoard.layer),
                    Effect.provide(Activities.layer),
                    Effect.provide(MemoryReceipts),
                    Effect.provideContext(h.context)
                );

                expect(
                    (yield* reads.overview).uncertain.map((row) => row.id)
                ).toEqual(["k-one"]);
            })
        ));
});

describe("durable facts", () => {
    it("does not clear the Journal of a Ticket that opened again after retention listed it", () =>
        run(
            Effect.gen(function* () {
                const h = yield* opened();
                const journal = yield* memoryJournal;

                yield* journal.append("k-one", userMessage("active work"));
                yield* h.engine.stop("k-one", "stop");

                const ended = yield* h.store.ticket("k-one");

                if (ended?.ended === undefined)
                    return yield* Effect.die("not ended");

                yield* h.store.saveTicket({
                    ...ended,
                    ended: { ...ended.ended, at: "2000-01-01T00:00:00Z" },
                });

                // Between the list and the clearing transaction, an attach opens the Ticket again.
                const racing: Store["Service"] = {
                    ...h.store,
                    endedBefore: (before) =>
                        h.store
                            .endedBefore(before)
                            .pipe(
                                Effect.tap(() => h.store.saveTicket(h.ticket))
                            ),
                };

                const cleared = yield* retentionPass.pipe(
                    Effect.provideService(Store, racing),
                    Effect.provideService(Journal, journal),
                    Effect.provideService(KeepDays, 1)
                );

                expect(cleared).toBe(0);
                expect(yield* journal.transcript("k-one")).toHaveLength(1);
            })
        ));

    it("does not bring a cancelled schedule back when its timer was already in hand", () =>
        run(
            Effect.gen(function* () {
                const h = yield* opened();

                yield* h.book.create(h.ticket, {
                    cron: "0 9 * * 1",
                    text: "weekly",
                });

                const timer = (yield* h.timers.due(
                    Number.MAX_SAFE_INTEGER
                )).find((entry) => entry.kind === "chat-schedule");

                if (timer === undefined) return yield* Effect.die("no timer");

                const post = h.ticket.channels[0];

                if (post === undefined) return yield* Effect.die("no post");

                const [stored] = yield* h.book.list(post);

                yield* h.book.cancel(h.ticket, stored?.schedule.id ?? "");

                const handlers = yield* chatScheduleHandlers.pipe(
                    Effect.provideContext(h.context)
                );

                yield* handlers.timers.get(timer.kind)?.(timer) ?? Effect.void;
                expect(yield* h.book.list(post)).toEqual([]);
            })
        ));

    it("gives a Ticket the close of its Thread that came while its Eval ran", () =>
        run(
            Effect.gen(function* () {
                const h = yield* engineHarness(policy, accept(), {
                    storage: sqliteAt(":memory:"),
                    ownThread: () => "teams:c1",
                });

                yield* h.raw.admit(person);
                yield* h.raw.threadClosed(
                    "teams:c1",
                    "merged",
                    "2026-11-11T01:00:00Z"
                );
                yield* h.raw.drain("teams:c1");
                yield* h.engine.report("k-one", {
                    state: "ready",
                    text: "Done",
                });

                expect((yield* h.store.ticket("k-one"))?.ended?.outcome).toBe(
                    "completed"
                );
            })
        ));

    it("does not give a Ticket the old close of a Thread that was opened again", () =>
        run(
            Effect.gen(function* () {
                const h = yield* engineHarness(policy, accept(), {
                    storage: sqliteAt(":memory:"),
                    ownThread: () => "teams:c1",
                });

                yield* h.raw.admit(person);
                yield* h.raw.threadClosed(
                    "teams:c1",
                    "closed",
                    "2026-11-11T01:00:00Z"
                );
                yield* h.raw.threadReopened("teams:c1");
                yield* h.raw.drain("teams:c1");
                yield* h.engine.report("k-one", {
                    state: "ready",
                    text: "Done",
                });

                const ticket = yield* h.store.ticket("k-one");

                expect(ticket?.ended).toBeUndefined();
                expect(ticket?.follows?.[0]?.closed).toBeUndefined();
            })
        ));

    it("keeps a notice that comes during a run in the Journal, and puts it in the history after the run", () =>
        run(
            Effect.gen(function* () {
                const journal = yield* memoryJournal;
                const state = yield* newAgentState([]);
                const started = yield* Deferred.make<void>();
                const release = yield* Deferred.make<void>();

                const inbox = yield* mailbox(journal, state, () =>
                    Deferred.succeed(started, undefined).pipe(
                        Effect.andThen(Deferred.await(release)),
                        Effect.as(undefined)
                    )
                );

                yield* inbox.deliver("begin");
                yield* Deferred.await(started);
                yield* inbox.notice("Ticket k-1 completed");

                // The run still works: the notice is stored already.
                expect(yield* journal.inbox(ORCHESTRATOR)).toHaveLength(1);

                yield* Deferred.succeed(release, undefined);

                const history = yield* journal
                    .transcript(ORCHESTRATOR)
                    .pipe(
                        Effect.repeat({ until: (all) => all.length > 0 }),
                        Effect.timeout("2 seconds")
                    );

                expect(JSON.stringify(history)).toContain(
                    "Ticket k-1 completed"
                );
                expect(yield* journal.inbox(ORCHESTRATOR)).toEqual([]);
            })
        ));
});

describe("limits", () => {
    it("does not decode a config whose worker count is 0", () => {
        const decode = (maxWorkers: number) =>
            Schema.decodeUnknownSync(HaumeaConfigSchema)({
                models: { url: "u", apiKey: "k", worker: "w", assessor: "a" },
                sources: {},
                policy: { ...policy, sources: {} },
                agents: { maxWorkers },
            });

        expect(() => decode(0)).toThrow();
        expect(() => decode(1.5)).toThrow();
        expect(agentsOf(decode(2)).maxWorkers).toBe(2);
    });

    it("lets no call of a run work without a slot while another of its calls still waits", () =>
        run(
            Effect.gen(function* () {
                const slots = yield* workerSlots(1);
                const first = { slot: false, waits: 0 };
                const second = { slot: false, waits: 0 };
                const one = yield* Deferred.make<void>();
                const two = yield* Deferred.make<void>();
                const waiting = yield* Deferred.make<void>();
                const running = yield* Deferred.make<void>();
                const resumed = yield* Deferred.make<void>();
                const done = yield* Deferred.make<void>();

                const work = yield* slots
                    .during(
                        first,
                        Effect.all(
                            [
                                slots
                                    .outside(first, Deferred.await(one))
                                    .pipe(
                                        Effect.andThen(
                                            Deferred.succeed(resumed, undefined)
                                        )
                                    ),
                                slots.outside(
                                    first,
                                    Deferred.succeed(waiting, undefined).pipe(
                                        Effect.andThen(Deferred.await(two))
                                    )
                                ),
                            ],
                            { concurrency: "unbounded" }
                        )
                    )
                    .pipe(Effect.forkChild);

                yield* Deferred.await(waiting);

                // Another Ticket takes the one slot.
                const other = yield* slots
                    .during(
                        second,
                        Deferred.succeed(running, undefined).pipe(
                            Effect.andThen(Deferred.await(done))
                        )
                    )
                    .pipe(Effect.forkChild);

                yield* Deferred.await(running);
                yield* Deferred.succeed(one, undefined);

                // The first call's approval came, and the slot is taken: it does not go on.
                expect(
                    yield* Deferred.await(resumed).pipe(
                        Effect.timeoutOption("100 millis")
                    )
                ).toEqual(Option.none());

                yield* Deferred.succeed(done, undefined);
                yield* Deferred.await(resumed);
                expect(first.slot).toBe(true);

                yield* Deferred.succeed(two, undefined);
                yield* Fiber.join(work);
                yield* Fiber.join(other);
                expect(first.slot || second.slot).toBe(false);
            })
        ));
});
