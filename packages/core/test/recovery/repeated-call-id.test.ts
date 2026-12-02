// A model provider may send one call id two times (some number the calls of each answer from the start). The host
// makes the identity of a call: a write that reuses the id of an earlier read has a record of its own, so a crash
// that cuts it leaves an uncertain write, never the read's old result.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Queue, Ref } from "effect";
import { Prompt, type Response } from "effect/ai";
import { Journal, MemoryJournal } from "../../src/agent/journal.ts";
import { toolResults, userMessage } from "../../src/agent/loop.ts";
import { textOutput } from "../../src/agent/tool.ts";
import type { Ticket } from "../../src/core/models/ticket.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import { Store } from "../../src/core/ports.ts";
import { MemoryStore } from "../../src/store/memory.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { agentHarness } from "../support/agent.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [
        { tool: "read_thing", tier: "read" },
        { tool: "delete_thing", tier: "auto" },
    ],
};

const ticket: Ticket = {
    id: "k-1",
    title: "Old builds",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true },
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "Delete the oldest build",
    },
    originTriggerId: "t1",
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "c1" }],
    reports: [],
};

const input = {
    id: "t1",
    text: "delete the oldest build",
    from: "alice",
    human: true,
};

const call = (
    id: string,
    name: string,
    params: Record<string, string> = {}
): Response.PartEncoded => ({
    type: "tool-call",
    id,
    name,
    params,
    providerExecuted: false,
});

const STATES: ReadonlyArray<
    readonly [string, () => Layer.Layer<Journal | Store, unknown>]
> = [
    ["memory", () => Layer.mergeAll(MemoryJournal, MemoryStore)],
    ["sqlite", () => sqliteAt(":memory:")],
];

for (const [name, state] of STATES)
    describe(`a repeated call id of the model, on ${name}`, () => {
        it.effect(
            "a model that repeats a call id does not hide a cut write",
            () =>
                Effect.gen(function* () {
                    // One state for two processes: the first one dies while the write runs.
                    const shared = Layer.succeedContext(
                        yield* Layer.build(state())
                    ).pipe(Layer.orDie);

                    const first = yield* agentHarness(
                        [
                            [call("call_0", "read_thing")],
                            // The provider numbers the calls of each answer from the start.
                            [call("call_0", "delete_thing")],
                        ],
                        {
                            policy,
                            state: shared,
                            tools: [
                                {
                                    name: "read_thing",
                                    readOnly: true,
                                    answer: () => "the oldest build is 41",
                                },
                                {
                                    name: "delete_thing",
                                    readOnly: false,
                                    // The process dies while the write runs.
                                    run: () => Effect.never,
                                },
                            ],
                        }
                    );

                    yield* first.executor.start(ticket, [input]);

                    for (let turn = 0; turn < 5000; turn++) {
                        if ((yield* Ref.get(first.runs)).length === 2) break;

                        yield* Effect.yieldNow;
                    }

                    // The write has its own intent, under an id of the host's, and no outcome.
                    const cut = yield* first.journal.unfinished(ticket.id);

                    expect(cut).toMatchObject([
                        { tool: "delete_thing", replay: "unsafe" },
                    ]);

                    const writeId = cut[0]?.id ?? "";

                    expect(writeId).not.toBe("call_0");
                    expect(
                        (yield* first.journal.outcome(ticket.id, "call_0"))
                            ?.text
                    ).toContain("the oldest build is 41");

                    // The process after the restart.
                    const second = yield* agentHarness(
                        [
                            [
                                call("r1", "haumea_report", {
                                    state: "blocked",
                                    text: "The delete may have run.",
                                }),
                            ],
                        ],
                        {
                            policy,
                            state: shared,
                            tools: [
                                { name: "read_thing", readOnly: true },
                                { name: "delete_thing", readOnly: false },
                            ],
                        }
                    );

                    yield* second.executor.recover([ticket]);
                    yield* Queue.take(second.reports);

                    // The write is uncertain: a person is told, and it is not run a second time.
                    const recorded = yield* Queue.poll(second.requests);

                    expect(recorded._tag === "Some" && recorded.value).toEqual({
                        method: "recordUncertain",
                        args: [ticket.id, writeId],
                    });
                    expect(yield* Ref.get(second.runs)).toEqual([]);

                    // It got the `interrupted` result, not the read's old one, and the read keeps its own.
                    const outcome = yield* second.journal.outcome(
                        ticket.id,
                        writeId
                    );

                    expect(outcome?.unknownOutcome).toBe(true);
                    expect(outcome?.text).not.toContain("the oldest build");
                    expect(
                        (yield* second.journal.intent(ticket.id, "call_0"))
                            ?.tool
                    ).toBe("read_thing");
                    expect(
                        (yield* second.journal.outcome(ticket.id, "call_0"))
                            ?.text
                    ).toContain("the oldest build is 41");
                    expect(yield* second.journal.unfinished(ticket.id)).toEqual(
                        []
                    );
                })
        );
        it.effect(
            "a cut write that took the id of an answered read in a record of before is uncertain, and the read keeps its record",
            () =>
                Effect.gen(function* () {
                    const h = yield* agentHarness(
                        [
                            [
                                call("r1", "haumea_report", {
                                    state: "blocked",
                                    text: "The delete may have run.",
                                }),
                            ],
                        ],
                        {
                            policy,
                            state: state().pipe(Layer.orDie),
                            tools: [
                                { name: "read_thing", readOnly: true },
                                { name: "delete_thing", readOnly: false },
                            ],
                        }
                    );

                    const asked = (name: string) =>
                        Prompt.makeMessage("assistant", {
                            content: [
                                Prompt.makePart("tool-call", {
                                    id: "call_0",
                                    name,
                                    params: {},
                                    providerExecuted: false,
                                }),
                            ],
                        });

                    // What a crash left before the host made the ids: the write's intent was dropped, and the
                    // Journal's one row under the id is the read's, with the read's result.
                    yield* h.journal.append(
                        ticket.id,
                        userMessage("delete it")
                    );
                    yield* h.journal.append(ticket.id, asked("read_thing"));
                    yield* h.journal.append(
                        ticket.id,
                        toolResults(
                            [{ id: "call_0", name: "read_thing", args: {} }],
                            [textOutput("the oldest build is 41")]
                        )
                    );
                    yield* h.journal.append(ticket.id, asked("delete_thing"));
                    yield* h.journal.begin({
                        id: "call_0",
                        ticketId: ticket.id,
                        tool: "read_thing",
                        args: {},
                        replay: "safe",
                    });
                    yield* h.journal.finish(
                        "call_0",
                        textOutput("the oldest build is 41"),
                        ticket.id
                    );

                    yield* h.executor.recover([ticket]);
                    yield* Queue.take(h.reports);

                    const recorded = yield* Queue.poll(h.requests);

                    expect(recorded._tag === "Some" && recorded.value).toEqual({
                        method: "recordUncertain",
                        args: [ticket.id, "call_0"],
                    });
                    expect(yield* Ref.get(h.runs)).toEqual([]);

                    // The write's result in the history is `interrupted`; the read's record is not touched.
                    const history = JSON.stringify(
                        yield* h.journal.transcript(ticket.id)
                    );

                    expect(history).toContain("interrupted");
                    expect(
                        (yield* h.journal.outcome(ticket.id, "call_0"))?.text
                    ).toBe("the oldest build is 41");
                })
        );
    });
