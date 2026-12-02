// A defect in a run is an explicit, durable decision (invariant 10), never a silent end of the session's fiber: a
// tool that dies ends its call (a write as an unknown outcome, a read as a failed call) and the run goes on; any
// other defect is logged with its cause, accounts for the calls it cut, releases the session and reports `failed`,
// and a later Input runs.
import { describe, expect, it } from "@effect/vitest";
import { Context, Effect, Layer, Logger, Queue, Ref } from "effect";
import type { Response } from "effect/ai";
import { Journal, MemoryJournal } from "../src/agent/journal.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Store } from "../src/core/ports.ts";
import {
    READ_DIED,
    RUN_DIED_REPORT,
    WRITE_DIED,
} from "../src/executor/run-died.ts";
import { MemoryStore } from "../src/store/memory.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";
import { agentHarness, type FakeTool } from "./support/agent.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [
        { tool: "jira_create_issue", tier: "auto" },
        { tool: "jira_get_issue", tier: "read" },
    ],
};

const ticket: Ticket = {
    id: "k-1",
    title: "Checkout 500s",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true },
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "File the issue",
    },
    originTriggerId: "t1",
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "c1" }],
    reports: [],
};

const input = { id: "t1", text: "file an issue", from: "alice", human: true };
const later = { id: "t2", text: "and now?", from: "alice", human: true };

const call = (id: string, name: string): Response.PartEncoded => ({
    type: "tool-call",
    id,
    name,
    params: {},
    providerExecuted: false,
});

const boom = () => Effect.die(new Error("boom in the tool"));

const STATES: ReadonlyArray<
    readonly [string, () => Layer.Layer<Journal | Store, unknown>]
> = [
    ["memory", () => Layer.mergeAll(MemoryJournal, MemoryStore)],
    ["sqlite", () => sqliteAt(":memory:")],
];

/** The error lines of the log, each as the JSON of its message: the text and the data. */
const errorLog = () => {
    const lines: Array<string> = [];

    const layer = Logger.layer([
        Logger.make(({ message, logLevel }) => {
            if (logLevel === "Error") lines.push(JSON.stringify(message));
        }),
    ]);

    return { lines, layer };
};

for (const [name, state] of STATES)
    describe(`a defect in a run, on ${name}`, () => {
        for (const [kind, tool, tier] of [
            ["write", "jira_create_issue", "auto"],
            ["read", "jira_get_issue", "read"],
        ] as const)
            it.effect(
                `a ${kind} whose tool dies ends its call, not the run (${tier})`,
                () =>
                    Effect.gen(function* () {
                        const tools: ReadonlyArray<FakeTool> = [
                            {
                                name: tool,
                                readOnly: kind === "read",
                                run: boom,
                            },
                        ];

                        const h = yield* agentHarness(
                            [
                                [call("c1", tool)],
                                [{ type: "text", text: "It failed." }],
                            ],
                            { policy, tools, state: state().pipe(Layer.orDie) }
                        );

                        yield* h.executor.start(ticket, [input]);

                        // The run goes on: the model reads the call's result and the run ends with its words.
                        expect((yield* Queue.take(h.reports)).report).toEqual({
                            state: "waiting",
                            text: "It failed.",
                        });

                        const outcome = yield* h.journal.outcome(
                            ticket.id,
                            "c1"
                        );

                        const prompts = yield* Ref.get(h.prompts);

                        expect(yield* Ref.get(h.runs)).toHaveLength(1);
                        expect(yield* h.journal.unfinished(ticket.id)).toEqual(
                            []
                        );
                        expect(JSON.stringify(prompts.at(-1))).toContain(
                            kind === "write" ? WRITE_DIED : READ_DIED
                        );
                        expect(outcome?.isError).toBe(true);
                        expect(outcome?.unknownOutcome).toBe(
                            kind === "write" ? true : undefined
                        );

                        // A write that died may have happened: a person is told. A read changed nothing.
                        const recorded = yield* Queue.poll(h.requests);

                        expect(
                            recorded._tag === "Some"
                                ? recorded.value
                                : undefined
                        ).toEqual(
                            kind === "write"
                                ? {
                                      method: "recordUncertain",
                                      args: [ticket.id, "c1"],
                                  }
                                : undefined
                        );
                    })
            );

        it.effect(
            "a run that dies reports failed, records its cut write as uncertain, and the next Input runs",
            () =>
                Effect.gen(function* () {
                    const base = yield* Layer.build(state());
                    const journal = Context.get(base, Journal);
                    const broken = yield* Ref.make(true);

                    // The Journal write of the call's outcome dies one time, after the write ran: a defect of the
                    // run outside the tool.
                    const dying: Journal["Service"] = {
                        ...journal,
                        finish: (callId, outcome, ticketId) =>
                            Effect.flatMap(
                                Ref.getAndSet(broken, false),
                                (die) =>
                                    die
                                        ? Effect.die(
                                              new Error("the disk is gone")
                                          )
                                        : journal.finish(
                                              callId,
                                              outcome,
                                              ticketId
                                          )
                            ),
                    };

                    const log = errorLog();

                    const h = yield* agentHarness(
                        [
                            [call("c1", "jira_create_issue")],
                            [{ type: "text", text: "Back again." }],
                        ],
                        {
                            policy,
                            tools: [
                                { name: "jira_create_issue", readOnly: false },
                            ],
                            state: Layer.succeedContext(
                                Context.add(base, Journal, dying)
                            ),
                        }
                    );

                    yield* h.executor
                        .start(ticket, [input])
                        .pipe(Effect.provide(log.layer));

                    const report = yield* Queue.take(h.reports);

                    expect(report.report).toEqual({
                        state: "failed",
                        text: RUN_DIED_REPORT,
                    });
                    expect(report.assignmentId).toBe("k-1:a0");

                    // The write ran one time; it is uncertain, has its result, and a person is told.
                    expect(yield* Ref.get(h.runs)).toHaveLength(1);
                    expect(yield* journal.unfinished(ticket.id)).toEqual([]);
                    expect(
                        yield* journal.outcome(ticket.id, "c1")
                    ).toMatchObject({ text: WRITE_DIED, unknownOutcome: true });

                    const recorded = yield* Queue.poll(h.requests);

                    expect(
                        recorded._tag === "Some" ? recorded.value : undefined
                    ).toEqual({
                        method: "recordUncertain",
                        args: [ticket.id, "c1"],
                    });

                    // One error line names the cause, the Ticket and the Assignment.
                    const died = log.lines.filter((line) =>
                        line.includes("run died")
                    );

                    expect(died).toHaveLength(1);
                    expect(died[0]).toContain("the disk is gone");
                    expect(died[0]).toContain("k-1");
                    expect(died[0]).toContain("k-1:a0");

                    // The session is released: a later Input starts a run, which reads the cut write's result.
                    yield* h.executor.deliver(ticket, later);
                    expect((yield* Queue.take(h.reports)).report).toEqual({
                        state: "waiting",
                        text: "Back again.",
                    });
                    expect(yield* journal.inbox(ticket.id)).toEqual([]);

                    const prompts = yield* Ref.get(h.prompts);

                    expect(prompts).toHaveLength(2);
                    expect(JSON.stringify(prompts[1])).toContain(WRITE_DIED);
                    expect(JSON.stringify(prompts[1])).toContain("and now?");
                    expect(yield* Ref.get(h.runs)).toHaveLength(1);
                })
        );
    });
