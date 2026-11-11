// Regression tests from the 2026-11-06 review: the Executor on the SQLite Journal (R2, R3, R4).
import { prompt } from "../support/prompts.ts";
import { MemoryLessons } from "../../src/core/lessons.ts";
import { Services } from "../../src/app/catalog.ts";
import { StoredScripts } from "../../src/executor/stored-scripts.ts";
import { DEFAULT_CODE_SETTINGS } from "../../src/executor/code-sandbox.ts";
import { DEFAULT_DELEGATE_SETTINGS } from "../../src/executor/delegate-tool.ts";
import { ChatSchedules } from "../../src/app/chat-schedules.ts";
import { recordingOutbox, sourceFacts } from "../support/ports.ts";
import { describe, expect, it } from "@effect/vitest";
import { runtimeHarness } from "../support/runtime.ts";
import { Deferred, Effect, Layer, Queue, Ref } from "effect";
import { LanguageModel, type Prompt, type Response } from "effect/ai";
import { Journal } from "../../src/agent/journal.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";

const MemoryJournal = sqliteAt(":memory:");

import { userMessage } from "../../src/agent/loop.ts";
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
import { Prompt as PromptModule } from "effect/ai";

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

const ready = (id: string, text: string) =>
    call(id, "haumea_report", { state: "ready", text });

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
            Layer.mergeAll(recordingOutbox(sent), sourceFacts()),
            Approvals.layer.pipe(
                Layer.provide(MemoryApprovalLog),
                Layer.provide(MemoryTimers)
            ),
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

        return { ...services, runs, prompts, sent };
    });

const input = {
    id: "t1",
    text: "file a Jira issue",
    from: "alice",
    human: true,
};

const assistantCall = (id: string, name: string) =>
    PromptModule.makeMessage("assistant", {
        content: [
            PromptModule.makePart("tool-call", {
                id,
                name,
                params: {},
                providerExecuted: false,
            }),
        ],
    });

describe("review regressions: executor on SQLite", () => {
    it.effect("late input stays unread until the agent sees it", () =>
        Effect.gen(function* () {
            const entered = yield* Deferred.make<void>();
            const resume = yield* Deferred.make<void>();

            const { executor, journal } = yield* harness(
                [[ready("c1", "done")]],
                { entered, resume }
            );

            yield* executor.start(ticket, [input]);
            yield* Deferred.await(entered);
            yield* executor.deliver(ticket, {
                ...input,
                id: "late",
                text: "also check production",
            });
            expect(
                JSON.stringify(yield* journal.transcript(ticket.id))
            ).not.toContain("also check production");
            expect(yield* executor.unread(ticket.id)).toContain("late");
        })
    );
    it.effect(
        "recovery resumes an interrupted model turn without pending tool intents",
        () =>
            Effect.gen(function* () {
                const { executor, journal, prompts } = yield* harness([
                    [ready("c1", "done")],
                ]);

                yield* journal.enqueue(ticket.id, input);
                yield* journal.take(ticket.id, [input.id]);
                yield* journal.append(ticket.id, userMessage(input.text));
                yield* executor.recover([ticket]);
                yield* Effect.yieldNow;
                expect((yield* Ref.get(prompts)).length).toBeGreaterThan(0);
            })
    );
    it.effect(
        "recovery restores a finished tool outcome missing from the transcript",
        () =>
            Effect.gen(function* () {
                const { executor, journal, reports, prompts } = yield* harness([
                    [ready("c2", "done")],
                ]);

                yield* journal.append(ticket.id, userMessage(input.text));
                yield* journal.append(
                    ticket.id,
                    assistantCall("c1", "jira_create_issue")
                );
                yield* journal.begin({
                    id: "c1",
                    ticketId: ticket.id,
                    tool: "jira_create_issue",
                    args: {},
                    replay: "unsafe",
                });
                yield* journal.finish("c1", textOutput("Created HAUMEA-42"));
                yield* journal.enqueue(ticket.id, {
                    ...input,
                    id: "new",
                    text: "any update?",
                });
                yield* executor.recover([ticket]);
                yield* Queue.take(reports);
                expect(JSON.stringify((yield* Ref.get(prompts))[0])).toContain(
                    "Created HAUMEA-42"
                );
            })
    );
    it.effect(
        "recovery repairs a tool call interrupted while awaiting approval",
        () =>
            Effect.gen(function* () {
                const { executor, journal, reports, prompts } = yield* harness([
                    [ready("c2", "done")],
                ]);

                yield* journal.append(ticket.id, userMessage(input.text));
                yield* journal.append(
                    ticket.id,
                    assistantCall("c1", "jenkins_build_job")
                );
                // Authorization precedes journal.begin, so no intent exists while the approval is pending.
                yield* journal.enqueue(ticket.id, {
                    ...input,
                    id: "new",
                    text: "any update?",
                });
                yield* executor.recover([ticket]);
                yield* Queue.take(reports);
                const prompt = (yield* Ref.get(prompts))[0];

                const toolResults = prompt?.content.flatMap((m) =>
                    m.role === "tool" ? m.content : []
                );

                expect(
                    toolResults?.some(
                        (p) => p.type === "tool-result" && p.id === "c1"
                    )
                ).toBe(true);
            })
    );
});
