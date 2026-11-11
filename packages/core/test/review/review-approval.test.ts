// Regression tests from the 2026-11-06 review: approval registration (R9).
import { prompt } from "../support/prompts.ts";
import { MemoryLessons } from "../../src/core/lessons.ts";
import { Services } from "../../src/app/catalog.ts";
import { StoredScripts } from "../../src/executor/stored-scripts.ts";
import { DEFAULT_CODE_SETTINGS } from "../../src/executor/code-sandbox.ts";
import { DEFAULT_DELEGATE_SETTINGS } from "../../src/executor/delegate-tool.ts";
import { ChatSchedules } from "../../src/app/chat-schedules.ts";
import { outboxOf, sourceFacts } from "../support/ports.ts";
import { describe, expect, it } from "@effect/vitest";
import { runtimeHarness } from "../support/runtime.ts";
import { Deferred, Effect, Layer, Ref } from "effect";
import { LanguageModel, type Prompt, type Response } from "effect/ai";
import { Journal, MemoryJournal } from "../../src/agent/journal.ts";
import { textOutput, type AgentTool } from "../../src/agent/tool.ts";
import { Approvals, MemoryApprovalLog } from "../../src/core/approvals.ts";
import type { Ticket } from "../../src/core/models/ticket.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import { PolicySource, type OutboundMessage } from "../../src/core/ports.ts";
import { MemoryTimers } from "../../src/core/timers.ts";
import { AgentExecutor, ExecutorSettings } from "../../src/executor/agent.ts";
import { Llm } from "../../src/llm.ts";
import { Toolbox } from "../../src/tools/mcp.ts";
import { recordingCalls } from "../support/engine-calls.ts";
import { Activities } from "../../src/executor/activity.ts";
import { MemoryStore } from "../../src/store/memory.ts";
import { Store } from "../../src/core/ports.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [
        { tool: "jira_create_issue", tier: "auto" },
        { tool: "jenkins_build_job", tier: "confirm" },
        { tool: "jira_delete_issue", tier: "deny" },
        { tool: "datadog_*", tier: "read" },
    ],
};

const ticket: Ticket = {
    id: "k-1",
    title: "Checkout latency",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true },
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "Answer",
    },
    originTriggerId: "t1",
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "s\nc1" }],
    reports: [],
};

const call = (
    id: string,
    name: string,
    params: Record<string, string>
): Response.PartEncoded => ({
    type: "tool-call",
    id,
    name,
    params,
    providerExecuted: false,
});

/** Build the Executor with a scripted model and counting tools, and return its parts. */
const harness = (
    script: ReadonlyArray<ReadonlyArray<Response.PartEncoded>>,
    pause?: {
        entered: Deferred.Deferred<void>;
        resume: Deferred.Deferred<void>;
    }
) =>
    Effect.gen(function* () {
        const runs = yield* Ref.make<ReadonlyArray<string>>([]);
        const prompts = yield* Ref.make<ReadonlyArray<Prompt.Prompt>>([]);
        const sent = yield* Ref.make<ReadonlyArray<OutboundMessage>>([]);
        const turn = yield* Ref.make(0);

        const model = yield* LanguageModel.make({
            generateText: (options) =>
                Effect.gen(function* () {
                    yield* Ref.update(prompts, (all) => [
                        ...all,
                        options.prompt,
                    ]);

                    const index = yield* Ref.getAndUpdate(turn, (n) => n + 1);

                    if (pause !== undefined && index === 0) {
                        yield* Deferred.succeed(pause.entered, undefined);
                        yield* Deferred.await(pause.resume);
                    }

                    return [
                        ...(script[index] ?? [{ type: "text", text: "done" }]),
                    ];
                }),
            streamText: () => {
                throw new Error("not used");
            },
        });

        const tool = (name: string, readOnlyHint: boolean): AgentTool => ({
            name,
            description: name,
            parameters: { type: "object", properties: {} },
            readOnlyHint,
            run: () =>
                Ref.update(runs, (all) => [...all, name]).pipe(
                    Effect.as(textOutput(`${name} ok`))
                ),
        });

        const tools = [
            tool("jira_create_issue", false),
            tool("jenkins_build_job", false),
            tool("jira_delete_issue", false),
            tool("datadog_search_logs", true),
        ];

        const approvalsContext = yield* Layer.build(
            Approvals.layer.pipe(
                Layer.provide(MemoryApprovalLog),
                Layer.provide(MemoryTimers)
            )
        );

        const approvalsService = yield* Approvals.pipe(
            Effect.provideContext(approvalsContext)
        );

        const earlyAnswers = yield* Ref.make<ReadonlyArray<boolean>>([]);

        const deps = Layer.mergeAll(
            Layer.succeed(Llm, { worker: model, assessor: model }),
            Layer.succeed(Toolbox, { tools }),
            Layer.succeed(ExecutorSettings, {
                maxWorkers: 3,
                maxTurns: 30,
                maxResultChars: 40_000,
                compactAtTokens: 120_000,
                keepTokens: 20_000,
                prompt: prompt("worker.md"),
                code: DEFAULT_CODE_SETTINGS,
                delegate: DEFAULT_DELEGATE_SETTINGS,
            }),
            Layer.succeed(PolicySource, { current: Effect.succeed(policy) }),
            Layer.mergeAll(
                outboxOf((message) =>
                    Effect.gen(function* () {
                        yield* Ref.update(sent, (all) => [...all, message]);

                        if (message.approvalId !== undefined) {
                            const answered = yield* approvalsService.answer(
                                {
                                    approvalId: message.approvalId,
                                    verdict: "approve",
                                },
                                [message.channel]
                            );

                            yield* Ref.update(earlyAnswers, (all) => [
                                ...all,
                                answered,
                            ]);
                        }
                    })
                ),
                sourceFacts()
            ),
            Layer.succeed(Approvals, approvalsService),
            MemoryJournal,
            MemoryLessons,
            MemoryStore,
            Activities.layer,
            Services.none,
            StoredScripts.none,
            ChatSchedules.pipe(
                Layer.provide(Layer.mergeAll(MemoryTimers, MemoryStore))
            ),
            recordingCalls()
        );

        // Build the layers into the test's scope, so the Executor's runs live as long as the test.
        const context = yield* Layer.build(
            AgentExecutor.pipe(Layer.provideMerge(deps))
        );

        const services = yield* Effect.gen(function* () {
            const driven = yield* runtimeHarness();

            return {
                executor: driven.executor,
                journal: yield* Journal,
                reports: driven.reports,
                approvals: yield* Approvals,
                store: yield* Store,
                requests: driven.others,
            };
        }).pipe(Effect.provideContext(context));

        return { ...services, runs, prompts, sent, earlyAnswers };
    });

const input = {
    id: "t1",
    text: "file a Jira issue",
    from: "alice",
    human: true,
};

describe("review regressions: approval", () => {
    it.effect(
        "an approval received before the send finishes must not disappear",
        () =>
            Effect.gen(function* () {
                const { executor, approvals, earlyAnswers, runs } =
                    yield* harness([[call("c1", "jenkins_build_job", {})]]);

                yield* executor.start(ticket, [input]);
                yield* Ref.get(runs).pipe(
                    Effect.repeat({ until: (all) => all.length > 0 })
                );
                expect(yield* Ref.get(earlyAnswers)).toEqual([true]);
                expect(yield* Ref.get(runs)).toEqual(["jenkins_build_job"]);
                expect(yield* approvals.pending).toEqual([]);
            })
    );
});
