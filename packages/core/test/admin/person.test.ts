// Tests of what a person reads and answers in the dashboard: the whole question of a piece of work with where
// it is answered, a tool call told apart by why it did not answer, and what Ask honestly says it can do.
import { Effect, Layer, type Schema } from "effect";
import { Prompt } from "effect/ai";
import { describe, expect, it } from "vitest";
import {
    argumentsOf,
    capabilityOf,
    exampleArguments,
} from "../../src/admin/person/capability.ts";
import { personViews } from "../../src/admin/person.ts";
import { needOf, needsOf } from "../../src/admin/person/needs.ts";
import {
    approvalIdOf,
    callSteps,
    type CallFacts,
} from "../../src/admin/person/steps.ts";
import { invalidArguments } from "../../src/agent/loop.ts";
import { type AgentTool, errorOutput } from "../../src/agent/tool.ts";
import {
    type ApprovalRequest,
    MemoryApprovalLog,
} from "../../src/core/approvals.ts";
import type { Report } from "../../src/core/models/report.ts";
import type { Ticket } from "../../src/core/models/ticket.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import { Assessment } from "../../src/core/ports.ts";
import { OFFLINE_SYNTAX } from "../../src/plugins/testing/offline-model.ts";
import { collectingInbox } from "../../src/sources/inbox.ts";
import { type RunningSource, Sources } from "../../src/sources/registry.ts";
import { engineHarness } from "../support/harness.ts";

const policy: PolicyConfig = {
    mode: "auto",
    rules: [],
    sources: {},
    tools: [
        { tool: "builds_echo", tier: "read" },
        { tool: "builds_env", tier: "confirm" },
        { tool: "builds_fail", tier: "auto" },
        { tool: "builds_drop", tier: "deny" },
    ],
};

const LONG =
    "I stopped before the deploy.\n\nThe build is green, but the change freeze of the payments team runs until Friday. Shall I wait for Friday, or deploy to staging only? Say which, and name who approved it.";

const ticket = (report: Report, change: Partial<Ticket> = {}): Ticket => ({
    id: "k-1",
    title: "Deploy payments",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "console", id: "operator", human: true },
        basis: { via: "addressed", source: "console", row: "direct" },
        rules: [],
        scope: "Deploy payments",
    },
    originTriggerId: "console:m1",
    threads: ["console:conv-1"],
    channels: [
        { source: "console", address: "conv-1" },
        { source: "teams", address: "19:room" },
    ],
    reports: [report],
    assignments: [
        {
            id: "a-1",
            state: "running",
            createdAt: "2026-12-01T10:00:00.000Z",
            report,
        },
    ],
    ...change,
});

const blocked: Report = {
    state: "blocked",
    text: LONG,
    at: "2026-12-01T10:05:00.000Z",
};

const request: ApprovalRequest = {
    id: "k-1:c1",
    ticketId: "k-1",
    tool: "builds_env",
    summary: "name=HOME",
    channels: [{ source: "console", address: "conv-1" }],
};

describe("what a piece of work needs from a person", () => {
    it("gives the agent's question whole, with the conversation of Ask where the dashboard answers it", () => {
        expect(needOf(ticket(blocked), [], "console")).toEqual({
            ticketId: "k-1",
            title: "Deploy payments",
            conversation: "conv-1",
            elsewhere: ["teams"],
            kind: "question",
            key: "k-1:question:2026-12-01T10:05:00.000Z",
            // Not the first 120 characters of the first line: every line of the Report.
            text: LONG,
            failed: false,
            at: "2026-12-01T10:05:00.000Z",
        });
    });

    it("has no conversation for work that was asked for elsewhere, so the page offers no answer field", () => {
        const need = needOf(
            ticket(blocked, {
                channels: [{ source: "teams", address: "19:room" }],
            }),
            [],
            "console"
        );

        expect(need?.conversation).toBeUndefined();
        expect(need?.elsewhere).toEqual(["teams"]);
    });

    it("puts an Approval before the question, and names a new need of the same Ticket with another key", () => {
        const approval = needOf(ticket(blocked), [request], "console");

        expect(approval).toMatchObject({
            kind: "approval",
            key: "k-1:c1",
            approval: { tool: "builds_env", conversation: "conv-1" },
        });

        const later = needOf(
            ticket({ ...blocked, at: "2026-12-01T11:00:00.000Z" }),
            [],
            "console"
        );

        expect(later?.key).not.toBe(
            needOf(ticket(blocked), [], "console")?.key
        );
    });

    it("asks a person to confirm a result that no event confirmed in time", () => {
        const ready: Report = {
            state: "ready",
            text: "Restarted the worker [1].",
            at: "2026-12-01T10:05:00.000Z",
        };

        expect(
            needOf(
                ticket(ready, {
                    verifying: {
                        assignmentId: "a-1",
                        thread: "ci:build-main",
                        since: ready.at,
                        until: "2026-12-01T10:35:00.000Z",
                        asked: true,
                    },
                }),
                [],
                "console"
            )
        ).toMatchObject({
            kind: "confirm",
            text: "Restarted the worker [1].",
            asks: "ci:build-main did not confirm this result in time. Is it fixed?",
        });
    });

    it("lists nothing for work that waits for its agent or that ended", () => {
        const working: Report = { ...blocked, state: "progress" };

        expect(
            needsOf(
                [
                    ticket(working),
                    ticket(blocked, {
                        ended: {
                            by: "person",
                            outcome: "stopped",
                            at: "2026-12-01T10:06:00.000Z",
                        },
                    }),
                ],
                [],
                "console"
            )
        ).toEqual([]);
    });
});

const call = (id: string, name: string, params: Schema.Json = {}) =>
    Prompt.makeMessage("assistant", {
        content: [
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

const NEVER_BEGAN: CallFacts = { intent: undefined, approval: undefined };

const ran = (id: string, tool: string): CallFacts => ({
    intent: {
        id,
        ticketId: "k-1",
        tool,
        args: {},
        replay: "safe",
    },
    approval: undefined,
});

describe("the tool calls of a piece of work as steps", () => {
    it("pairs a call with its answer and leaves the host's own tools out", () => {
        expect(
            callSteps(
                [
                    call("c1", "builds_echo", { text: "hi" }),
                    result("c1", "builds_echo", "hi"),
                    call("r1", "haumea_report", { state: "ready" }),
                    result("r1", "haumea_report", "Recorded."),
                ],
                policy,
                () => ran("c1", "builds_echo")
            )
        ).toEqual([
            {
                id: "c1",
                tool: "builds_echo",
                input: '{"text":"hi"}',
                output: "hi",
                state: "done",
            },
        ]);
    });

    it("says that a call waits for a person while its Approval is pending, and runs otherwise", () => {
        const pending: CallFacts = {
            intent: undefined,
            approval: { request, state: "pending", askedAt: 1 },
        };

        const steps = (facts: CallFacts) =>
            callSteps([call("c1", "builds_env")], policy, () => facts);

        expect(steps(pending)[0]?.state).toBe("waiting");
        expect(steps(NEVER_BEGAN)[0]?.state).toBe("running");
        expect(approvalIdOf("k-1", "c1")).toBe(request.id);
    });

    it("tells a tool that ran and failed from a call the Policy refused", () => {
        const failed = callSteps(
            [
                call("c1", "builds_fail"),
                result("c1", "builds_fail", "no such job", true),
            ],
            policy,
            () => ran("c1", "builds_fail")
        )[0];

        // The tool's own message is the output; the page shows it as code and writes no sentence over it.
        expect(failed).toMatchObject({
            state: "failed",
            output: "no such job",
        });
        expect(failed?.said).toBeUndefined();

        const refused = (tool: string) =>
            callSteps(
                [
                    call("c1", tool),
                    result("c1", tool, "The host's words for the agent.", true),
                ],
                policy,
                () => NEVER_BEGAN
            )[0];

        expect(refused("builds_exit")).toMatchObject({
            state: "refused",
            said: "No tool permission of the Policy names builds_exit, so haumea may not call it. Add one to let it run.",
            policy: true,
        });
        expect(refused("builds_drop")).toMatchObject({
            state: "refused",
            said: "Tool permission 4 of the Policy (builds_drop) denies this call.",
            policy: true,
        });

        // The Policy allows the call now: the host's own reason stands, and no link to the Policy is offered.
        const other = refused("builds_echo");

        expect(other?.said).toBe("The host's words for the agent.");
        expect(other?.policy).toBeUndefined();
    });

    it("says that a person denied a call, or that nobody answered in time", () => {
        const after = (state: "deny" | "expired") =>
            callSteps(
                [
                    call("c1", "builds_env"),
                    result(
                        "c1",
                        "builds_env",
                        "A person denied the call.",
                        true
                    ),
                ],
                policy,
                () => ({
                    intent: undefined,
                    approval: { request, state, askedAt: 1, settledAt: 2 },
                })
            )[0];

        expect(after("deny")).toMatchObject({
            state: "denied",
            said: "A person denied this call.",
        });
        expect(after("expired")?.said).toBe(
            "Nobody approved this call in time."
        );
    });

    it("names the argument that did not fit, whether the host or the tool found it", () => {
        const byTool = callSteps(
            [
                call("c1", "on_call_lookup", { service: "payments" }),
                result(
                    "c1",
                    "on_call_lookup",
                    'The arguments of on_call_lookup are not valid: SchemaError(Missing key\n  at ["team"])',
                    true
                ),
            ],
            policy,
            () => ran("c1", "on_call_lookup")
        )[0];

        expect(byTool).toMatchObject({
            state: "invalid",
            field: "team",
            said: "The argument team did not fit on_call_lookup, so it did not run.",
        });

        const byHost = callSteps(
            [
                call("c2", "builds_echo", "not an object"),
                result(
                    "c2",
                    "builds_echo",
                    errorOutput(invalidArguments("builds_echo")).text,
                    true
                ),
            ],
            policy,
            () => NEVER_BEGAN
        )[0];

        expect(byHost?.state).toBe("invalid");
        expect(byHost?.field).toBeUndefined();
    });
});

const tool = (
    name: string,
    parameters: AgentTool["parameters"]
): AgentTool => ({
    name,
    description: `The tool ${name}.`,
    parameters,
    readOnlyHint: false,
    run: () => Effect.succeed(errorOutput("not run in this test")),
});

const tools = [
    tool("builds_exit", { type: "object", properties: {} }),
    tool("builds_env", {
        type: "object",
        properties: { name: { type: "string" } },
    }),
    tool("builds_echo", {
        type: "object",
        properties: { text: { type: "string" }, times: { type: "integer" } },
        required: ["text"],
    }),
    tool("builds_fail", {
        type: "object",
        properties: { mode: { type: "string", enum: ["soft", "hard"] } },
        required: ["mode"],
    }),
];

describe("what Ask can do here", () => {
    it("gives the rule model's syntax and three messages that the Policy lets run, a call that asks last", () => {
        const capability = capabilityOf("plugin:offline", policy, tools);

        expect(capability.model).toEqual({
            name: "plugin:offline",
            rules: true,
        });
        expect(capability.syntax).toBe(OFFLINE_SYNTAX);
        expect(capability.examples).toEqual([
            {
                text: 'call builds_echo {"text":"hello"}',
                tool: "builds_echo",
                tier: "read",
            },
            {
                text: 'call builds_fail {"mode":"soft"}',
                tool: "builds_fail",
                tier: "auto",
            },
            {
                text: 'call builds_env {"name":"hello"}',
                tool: "builds_env",
                tier: "confirm",
            },
        ]);
        // A tool that no tool permission names is listed with its tier, and is never an example.
        expect(
            capability.tools.find((entry) => entry.name === "builds_exit")?.tier
        ).toBe("deny");
    });

    it("offers no typed example with a real model: a person writes a sentence", () => {
        const capability = capabilityOf("gpt-5", policy, tools);

        expect(capability.model.rules).toBe(false);
        expect(capability.syntax).toBeUndefined();
        expect(capability.examples).toEqual([]);
        expect(capability.tools).toHaveLength(4);
    });

    it("reads a tool's arguments from its schema, the required ones first", () => {
        expect(argumentsOf(tools[2]!.parameters)).toEqual([
            { name: "text", type: "string", required: true },
            { name: "times", type: "integer", required: false },
        ]);
        expect(exampleArguments({ type: "object" })).toEqual({});
        expect(
            exampleArguments({
                type: "object",
                properties: {
                    count: { type: "number" },
                    dry: { type: "boolean", default: false },
                },
                required: ["count", "dry"],
            })
        ).toEqual({ count: 1, dry: false });
    });
});

describe("a person's answer from the dashboard", () => {
    const answered = (asked: Ticket, text: string, ticketId = asked.id) =>
        Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const h = yield* engineHarness(
                        policy,
                        Assessment.Ignore({ reason: "no" })
                    );

                    const sent: Array<Trigger> = [];

                    yield* h.store.saveTicket(asked);

                    const views = yield* personViews.pipe(
                        Effect.provide(collectingInbox(sent)),
                        Effect.provide(MemoryApprovalLog),
                        Effect.provide(
                            Layer.succeed(Sources, {
                                // SAFETY: the views read the kind, the id and whether the Source is on.
                                instances: [
                                    {
                                        id: "console",
                                        kind: "console",
                                        enabled: true,
                                    } as RunningSource,
                                ],
                            })
                        ),
                        Effect.provideContext(h.context)
                    );

                    return {
                        done: yield* views.answer(ticketId, text),
                        needs: yield* views.needs,
                        sent,
                    };
                })
            )
        );

    it("becomes a message of the operator in the conversation the work belongs to", async () => {
        const { done, needs, sent } = await answered(
            ticket(blocked),
            "  Deploy to staging only.  "
        );

        expect(done).toMatchObject({ done: true });
        expect(needs.map((need) => need.kind)).toEqual(["question"]);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
            source: "console",
            threads: ["console:conv-1"],
            text: "Deploy to staging only.",
            actor: { id: "operator", human: true },
        });
        // An answer is a plain message: it carries no verdict of an Approval.
        expect(sent[0]?.approval).toBeUndefined();
    });

    it("is refused for work that was asked for elsewhere, with where to answer it", async () => {
        const { done, sent } = await answered(
            ticket(blocked, {
                channels: [{ source: "teams", address: "19:room" }],
            }),
            "Go on."
        );

        expect(done).toEqual({
            done: false,
            why: "Answer it where it was asked: teams. The dashboard answers only what was asked in Ask.",
        });
        expect(sent).toEqual([]);
    });

    it("is refused for an empty text, for unknown work and for work that waits for nobody", async () => {
        expect((await answered(ticket(blocked), "   ")).done).toMatchObject({
            done: false,
        });
        expect(
            (await answered(ticket(blocked), "Go on.", "k-none")).done
        ).toEqual({
            done: false,
            why: "This work does not wait for an answer now.",
        });

        const working = await answered(
            ticket({ ...blocked, state: "progress" }),
            "Go on."
        );

        expect(working.done.done).toBe(false);
        expect(working.sent).toEqual([]);
    });
});
