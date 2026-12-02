// Tests of why work waits for a person, as a typed fact: a failed tool, a refused call, a denied call, a lost
// Approval and a call with an unknown outcome are told apart from a question and from an Approval, each with its
// sentence, its age and its actions; the inbox puts what failed first, then what is late, then the decisions by
// age; and a message that could not be judged is in it, under a health board that says so.
import { Effect, type Schema } from "effect";
import { Prompt } from "effect/ai";
import { describe, expect, it } from "vitest";
import { adminReads } from "../../src/admin/api.ts";
import {
    healthWithJudging,
    inboxCounts,
    inboxOrder,
    judgingOf,
    newestOfEach,
    notJudgedItems,
    setupSteps,
    workItems,
    type InboxItem,
} from "../../src/admin/attention.ts";
import {
    LATE_AFTER,
    waitReason,
    type CallsKnown,
} from "../../src/admin/person/reason.ts";
import {
    callSteps,
    lastInput,
    turnsOf,
    type CallFacts,
} from "../../src/admin/person/steps.ts";
import { errorOutput } from "../../src/agent/tool.ts";
import type { ApprovalRequest } from "../../src/core/approvals.ts";
import { HealthBoard } from "../../src/core/health.ts";
import type { Decision } from "../../src/core/models/decision.ts";
import type { Report } from "../../src/core/models/report.ts";
import type { Ticket } from "../../src/core/models/ticket.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import { MemoryReceipts } from "../../src/core/outbox.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import { Assessment, AssessorError } from "../../src/core/ports.ts";
import { Activities } from "../../src/executor/activity.ts";
import { engineHarness } from "../support/harness.ts";

const policy: PolicyConfig = {
    mode: "auto",
    rules: [],
    sources: {
        console: { allowed: [{ id: "operator" }], bots: [], admission: {} },
    },
    tools: [
        { tool: "builds_echo", tier: "read" },
        { tool: "builds_env", tier: "confirm" },
        { tool: "builds_fail", tier: "auto" },
    ],
};

const NOW = Date.parse("2026-12-01T10:30:00.000Z");
const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const report = (state: Report["state"], text: string, minutes = 1): Report => ({
    state,
    text,
    at: at(minutes),
});

const ticket = (
    latest: Report | undefined,
    change: Partial<Ticket> = {}
): Ticket => {
    const attempt = {
        id: "a-1",
        state: "running" as const,
        createdAt: at(30),
    };

    return {
        id: "k-1",
        title: "Run builds_env",
        mandate: {
            policyVersion: "p1",
            strength: "explicit",
            actor: {
                source: "console",
                id: "operator",
                human: true,
                name: "Ada",
            },
            basis: { via: "addressed", source: "console", row: "direct" },
            rules: [],
            scope: "Run builds_env",
        },
        originTriggerId: "console:m1",
        threads: ["console:conv-1"],
        channels: [{ source: "console", address: "conv-1" }],
        reports: latest === undefined ? [] : [latest],
        assignments: [
            latest === undefined ? attempt : { ...attempt, report: latest },
        ],
        ...change,
    };
};

const said = (id: string, text: string) =>
    Prompt.makeMessage("user", {
        content: [
            Prompt.makePart("text", {
                text: `[person Ada, message ${id}]\n> ${text}`,
            }),
        ],
    });

const call = (
    id: string,
    name: string,
    params: Schema.Json = {},
    before = ""
) =>
    Prompt.makeMessage("assistant", {
        content: [
            ...(before === ""
                ? []
                : [Prompt.makePart("text", { text: before })]),
            Prompt.makePart("tool-call", {
                id,
                name,
                params,
                providerExecuted: false,
            }),
        ],
    });

const result = (id: string, name: string, text: string, failed = false) =>
    Prompt.makeMessage("tool", {
        content: [
            Prompt.makePart("tool-result", {
                id,
                name,
                isFailure: failed,
                result: `[call ${id}]\n${text}`,
                providerExecuted: false,
            }),
        ],
    });

const request: ApprovalRequest = {
    id: "k-1:c1",
    ticketId: "k-1",
    tool: "builds_env",
    summary: "name=PATH",
    channels: [{ source: "console", address: "conv-1" }],
};

/** What the records know, from a transcript and the facts of its calls. */
const known = (
    transcript: ReadonlyArray<Prompt.Message>,
    facts: Readonly<Record<string, CallFacts>> = {},
    ended = false
): CallsKnown => ({
    steps: callSteps(
        transcript,
        policy,
        (id) => facts[id] ?? { intent: undefined, approval: undefined },
        ended
    ),
    lastInput: lastInput(transcript),
    approvalOf: (id) => facts[id]?.approval,
});

const ran = (id: string, tool: string): CallFacts => ({
    intent: { id, ticketId: "k-1", tool, args: {}, replay: "safe" },
    approval: undefined,
});

describe("why a piece of work waits for a person", () => {
    it("calls a tool that ran and failed a failure, with the tool's error and Run again first", () => {
        const reason = waitReason(
            ticket(
                report(
                    "blocked",
                    "builds_fail did not run, or it failed: no such job"
                )
            ),
            [],
            NOW,
            known(
                [
                    said("console:m1", "call builds_fail {}"),
                    call("c1", "builds_fail"),
                    result(
                        "c1",
                        "builds_fail",
                        errorOutput("no such job").text ?? "no such job",
                        true
                    ),
                ],
                { c1: ran("c1", "builds_fail") }
            )
        );

        expect(reason).toMatchObject({
            kind: "failed-tool",
            group: "failed",
            tool: "builds_fail",
            callId: "c1",
            actions: ["retry", "answer", "stop"],
        });
        expect(reason?.said).toMatch(/^builds_fail ran and failed: /);
        expect(reason?.said).toContain("no such job");
    });

    it("calls a call that no tool permission names refused by the Policy, with the way to the permissions", () => {
        const reason = waitReason(
            ticket(report("blocked", "builds_exit did not run.")),
            [],
            NOW,
            known([
                said("console:m1", "call builds_exit {}"),
                call("c1", "builds_exit"),
                result("c1", "builds_exit", "refused", true),
            ])
        );

        expect(reason).toMatchObject({
            kind: "refused-by-policy",
            group: "failed",
            said: "No tool permission of the Policy names builds_exit, so haumea may not call it. Add one to let it run.",
        });
        expect(reason?.actions[0]).toBe("open-policy");
    });

    it("keeps the age of the Approval for a call a person denied: the item is a follow-up, not a new question", () => {
        const asked = NOW - 20 * 60_000;

        const reason = waitReason(
            ticket(
                report(
                    "blocked",
                    "builds_env did not run: A person denied the call.",
                    0
                )
            ),
            [],
            NOW,
            known(
                [
                    said("console:m1", 'call builds_env {"name":"PATH"}'),
                    call("c1", "builds_env", { name: "PATH" }),
                    result(
                        "c1",
                        "builds_env",
                        "A person denied the call.",
                        true
                    ),
                ],
                {
                    c1: {
                        intent: undefined,
                        approval: {
                            request,
                            state: "deny",
                            askedAt: asked,
                            settledAt: NOW - 1000,
                        },
                    },
                }
            )
        );

        expect(reason).toMatchObject({
            kind: "denied-by-person",
            since: asked,
            said: "A person denied builds_env. The call did not run. The agent was told and stopped.",
            actions: ["retry", "answer", "stop"],
        });
        // A denial is the person's own answer: it is no failure of haumea, and it does not count as one.
        expect(reason?.group).not.toBe("failed");
    });

    it("says that a restart lost the Approval, and never shows the agent's next line as a bare question", () => {
        const asked = NOW - 12 * 60_000;

        const reason = waitReason(
            ticket(
                report(
                    "blocked",
                    "This is the offline rule model: type call <tool> {json}.",
                    0
                )
            ),
            [],
            NOW,
            known(
                [
                    said("console:m1", 'call builds_env {"name":"HOME"}'),
                    call("c1", "builds_env", { name: "HOME" }),
                    result(
                        "c1",
                        "builds_env",
                        "interrupted: the host restarted",
                        true
                    ),
                ],
                {
                    c1: {
                        intent: undefined,
                        approval: {
                            request,
                            state: "superseded",
                            askedAt: asked,
                            settledAt: NOW - 60_000,
                        },
                    },
                }
            )
        );

        expect(reason).toMatchObject({
            kind: "approval-lost",
            group: "failed",
            since: asked,
        });
        expect(reason?.said).toMatch(
            /^haumea restarted while builds_env waited for your approval\./
        );
        expect(reason?.actions).toContain("retry");
    });

    it("reads a stop after a later message as a question: the call before that message is not what it is about", () => {
        const reason = waitReason(
            ticket(report("blocked", "Which monitor do you mean?")),
            [],
            NOW,
            known(
                [
                    said("console:m1", "call builds_fail {}"),
                    call("c1", "builds_fail"),
                    result("c1", "builds_fail", "no such job", true),
                    said("console:m2", "and the monitor?"),
                ],
                { c1: ran("c1", "builds_fail") }
            )
        );

        expect(reason).toMatchObject({
            kind: "question",
            group: "decision",
            detail: "Which monitor do you mean?",
            actions: ["answer", "retry", "stop"],
        });
    });

    it("marks an Approval that waits longer than ten minutes as late, with the time it was asked", () => {
        const pending = (asked: number) =>
            waitReason(
                ticket(undefined),
                [request],
                NOW,
                known([call("c1", "builds_env", { name: "PATH" })], {
                    c1: {
                        intent: undefined,
                        approval: { request, state: "pending", askedAt: asked },
                    },
                })
            );

        expect(pending(NOW - 60_000)).toMatchObject({
            kind: "approval",
            group: "decision",
            late: false,
            actions: ["approve", "deny"],
        });
        expect(pending(NOW - LATE_AFTER - 1)).toMatchObject({
            kind: "approval",
            group: "late",
            late: true,
            since: NOW - LATE_AFTER - 1,
        });
    });

    it("asks for a check of a call that was cut, also after the work ended, and for nothing else of ended work", () => {
        const ended = {
            by: "person" as const,
            outcome: "stopped" as const,
            at: at(2),
        };

        expect(
            waitReason(
                ticket(undefined, {
                    ended,
                    uncertain: [{ callId: "c9", tool: "deploy", at: at(5) }],
                }),
                [],
                NOW
            )
        ).toMatchObject({
            kind: "unknown-outcome",
            group: "failed",
            actions: ["check"],
            tool: "deploy",
        });
        expect(
            waitReason(ticket(undefined, { ended }), [], NOW)
        ).toBeUndefined();
        // Work that its agent works on waits for nobody.
        expect(
            waitReason(ticket(report("progress", "On it.")), [], NOW)
        ).toBeUndefined();
    });
});

describe("the calls of a conversation", () => {
    const transcript = [
        said("console:m1", "call builds_fail {}"),
        call("c1", "builds_fail", {}, "I try the job."),
        result("c1", "builds_fail", "no such job", true),
        said("console:m2", 'call builds_echo {"text":"after"}'),
        call("c2", "builds_echo", { text: "after" }),
        result("c2", "builds_echo", "after"),
    ];

    it("puts each call under the message it followed, with what the agent wrote before it", () => {
        const steps = known(transcript, {
            c1: ran("c1", "builds_fail"),
            c2: ran("c2", "builds_echo"),
        }).steps;

        expect(
            steps.map((step) => [step.id, step.messageId, step.why])
        ).toEqual([
            ["c1", "console:m1", "I try the job."],
            ["c2", "console:m2", undefined],
        ]);
        expect(turnsOf(transcript).map((turn) => turn.callIds)).toEqual([
            ["c1"],
            ["c2"],
        ]);
    });

    it("does not say that a call runs in work that ended: it did not run", () => {
        const waitingCall = [
            said("console:m1", 'call builds_env {"name":"USER"}'),
            call("c1", "builds_env", { name: "USER" }),
        ];

        expect(known(waitingCall).steps[0]?.state).toBe("running");
        expect(known(waitingCall, {}, true).steps[0]).toMatchObject({
            state: "dropped",
            said: "It did not run: the work ended first.",
        });
    });
});

const item = (
    id: string,
    kind: InboxItem["reason"]["kind"],
    group: InboxItem["reason"]["group"],
    minutes: number
): InboxItem => ({
    id,
    type: "work",
    title: id,
    reason: {
        kind,
        group,
        said: "",
        since: NOW - minutes * 60_000,
        late: group === "late",
        actions: [],
    },
});

const decision = (
    id: string,
    kind: Decision["kind"],
    minutes: number,
    change: Partial<Decision> = {}
): Decision => ({
    id: `d-${id}-${minutes}`,
    triggerId: id,
    threadKey: "console:conv-1",
    kind,
    reason:
        kind === "unavailable" ? "The model endpoint did not answer." : "asked",
    policyVersion: "p1",
    at: at(minutes),
    ...change,
});

const message = (id: string, minutes = 1): Trigger => ({
    id,
    source: "console",
    threads: ["console:conv-1"],
    actor: { source: "console", id: "operator", human: true, name: "Ada" },
    addressed: "direct",
    scope: { row: "direct", observed: false },
    text: `request ${id}`,
    channels: [{ source: "console", address: "conv-1" }],
    at: at(minutes),
});

describe("the inbox", () => {
    it("puts what failed first, then what is late, then the decisions, each group oldest first, and counts each one time", () => {
        const items = [
            item("new-approval", "approval", "decision", 1),
            item("old-question", "question", "decision", 8),
            item("late-approval", "approval", "late", 20),
            item("failed-new", "failed-tool", "failed", 2),
            item("failed-old", "refused-by-policy", "failed", 9),
        ].sort(inboxOrder);

        expect(items.map((entry) => entry.id)).toEqual([
            "failed-old",
            "failed-new",
            "late-approval",
            "old-question",
            "new-approval",
        ]);
        expect(inboxCounts(items)).toEqual({
            failed: 2,
            decisions: 3,
            late: 1,
            total: 5,
        });
    });

    it("lists a row one time, and only a row whose reason was looked up", () => {
        const reason = item("k-1", "question", "decision", 3).reason;

        // SAFETY: the entries read the id, the title and the reason of a row.
        const row = (id: string, has: boolean) =>
            ({ id, title: id, reason: has ? reason : undefined }) as never;

        expect(
            workItems(
                [row("k-1", true), row("k-1", true), row("k-2", false)],
                new Map()
            ).map((entry) => entry.id)
        ).toEqual(["k-1"]);
    });

    it("holds a message that was not judged until it is judged again, dismissed, or waits for a new judgement", () => {
        const failed = decision("console:m1", "unavailable", 5);

        const of = (decisions: Decision[], waiting: string[] = []) =>
            notJudgedItems(
                decisions,
                () => message("console:m1"),
                new Set(waiting),
                NOW
            ).map((entry) => [
                entry.reason.kind,
                entry.reason.group,
                entry.reason.actions,
            ]);

        expect(of([failed])).toEqual([
            ["not-judged", "failed", ["judge-again", "dismiss"]],
        ]);
        // Judged again and accepted: the newest Decision of the message says what became of it.
        expect(of([failed, decision("console:m1", "accept", 1)])).toEqual([]);
        expect(
            newestOfEach([failed, decision("console:m1", "accept", 1)])
        ).toHaveLength(1);
        expect(of([{ ...failed, dismissed: true }])).toEqual([]);
        // "Judge again" was pressed: the message waits, so its "not judged" entry gives way.
        expect(of([failed], ["console:m1"])).toEqual([]);
    });
});

describe("the judging of new messages", () => {
    it("fails while the newest judgement ended as not judged, and the health board says so in place of 'works'", () => {
        const judging = judgingOf(
            [],
            [
                decision("console:m1", "accept", 9),
                decision("console:m2", "unavailable", 2),
            ],
            undefined,
            NOW
        );

        expect(judging).toMatchObject({
            state: "failing",
            failed: { triggerId: "console:m2" },
        });

        const board = { evals: { state: "ok" as const, detail: "", since: 1 } };

        expect(healthWithJudging(board, judging, NOW)["evals"]).toMatchObject({
            state: "degraded",
            since: NOW - 2 * 60_000,
        });
        // The next judgement that works clears it.
        expect(
            judgingOf(
                [],
                [
                    decision("console:m2", "unavailable", 2),
                    decision("console:m3", "accept", 1),
                ],
                undefined,
                NOW
            ).state
        ).toBe("ok");
    });

    it("is slow when a message waits longer than thirty seconds, and never looks normal then", () => {
        expect(
            judgingOf([message("console:m1", 0.2)], [], undefined, NOW).state
        ).toBe("ok");

        const slow = judgingOf([message("console:m1", 2)], [], undefined, NOW);

        expect(slow).toMatchObject({
            state: "slow",
            waiting: 1,
            oldestAt: NOW - 120_000,
        });
        expect(healthWithJudging({}, slow, NOW)["evals"]?.state).toBe(
            "degraded"
        );
    });

    it("fails while the model that judges does not answer", () => {
        expect(
            judgingOf(
                [],
                [],
                { state: "degraded", detail: "did not answer", since: 5 },
                NOW
            )
        ).toMatchObject({ state: "failing" });
    });
});

describe("the three steps of a first setup", () => {
    const facts = {
        health: {},
        sources: [],
        received: false,
        policy: { ...policy, tools: [] },
        tools: [],
    };

    it("names what is missing with the one command that does it, and is done when all three hold", () => {
        expect(setupSteps(facts).map((step) => [step.id, step.done])).toEqual([
            ["model", false],
            ["source", false],
            ["tools", false],
        ]);
        expect(setupSteps(facts)[2]).toMatchObject({
            command: "haumea policy tool <pattern> <tier>",
            place: ["policy", "tools"],
        });

        const ready = setupSteps({
            health: {
                "model: worker": { state: "ok", detail: "answers", since: 1 },
                "model: assessor": { state: "ok", detail: "answers", since: 1 },
            },
            sources: [{ id: "console", kind: "console" }],
            received: true,
            policy,
            tools: ["builds_echo", "builds_exit"],
        });

        expect(ready.every((step) => step.done)).toBe(true);
        expect(ready[2]?.said).toBe("1 of 2 connected tools can be called.");
    });

    it("says that connected tools cannot be called while no tool permission names one", () => {
        expect(
            setupSteps({ ...facts, tools: ["builds_echo"] })[2]
        ).toMatchObject({
            done: false,
            said: "1 tool is connected and no tool permission names one, so none can be called.",
        });
    });
});

describe("the Overview after a judgement failed", () => {
    it("lists the message as not judged, counts it as failed, and reports the judging as failing", () =>
        Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const h = yield* engineHarness(
                        policy,
                        Assessment.Ignore({ reason: "no" }),
                        {
                            assess: () =>
                                Effect.fail(
                                    new AssessorError({
                                        message:
                                            "The model endpoint did not answer.",
                                    })
                                ),
                        }
                    );

                    const { reads, board } = yield* Effect.gen(function* () {
                        return {
                            reads: yield* adminReads,
                            board: yield* HealthBoard,
                        };
                    }).pipe(
                        Effect.provide(HealthBoard.layer),
                        Effect.provide(Activities.layer),
                        Effect.provide(MemoryReceipts),
                        Effect.provideContext(h.context)
                    );

                    yield* board.report("evals", "ok", "");
                    yield* h.engine.receive({
                        ...message("console:m1"),
                        at: new Date().toISOString(),
                    });

                    const overview = yield* reads.overview;

                    expect(overview.inbox.counts).toEqual({
                        failed: 1,
                        decisions: 0,
                        late: 0,
                        total: 1,
                    });
                    expect(overview.inbox.items[0]).toMatchObject({
                        type: "message",
                        triggerId: "console:m1",
                        reason: { kind: "not-judged", group: "failed" },
                    });
                    expect(overview.judging.state).toBe("failing");
                    expect(overview.health["evals"]?.state).toBe("degraded");

                    // One row for the message in the recent outcomes, also after it was judged a second time.
                    yield* h.engine.reevaluate("console:m1");

                    expect(
                        (yield* reads.outcomes).filter(
                            (outcome) => outcome.triggerId === "console:m1"
                        )
                    ).toHaveLength(1);
                    expect((yield* reads.overview).inbox.counts.total).toBe(1);
                })
            )
        ));
});
