// The agent Executor with a scripted model and counting tools, for tests of the agent's host tools (the same shape
// as `packages/core/test/executor.test.ts` builds; that file predates this helper).
import { prompt } from "./prompts.ts";
import { Lessons, MemoryLessons } from "../../src/core/lessons.ts";
import { Destinations } from "../../src/app/destinations.ts";
import type { Destination } from "../../src/core/models/destination.ts";
import { Services } from "../../src/app/catalog.ts";
import { StoredScripts } from "../../src/executor/stored-scripts.ts";
import { Effect, Layer, Ref } from "effect";
import { AiError, LanguageModel, Prompt, type Response } from "effect/ai";
import { Journal, MemoryJournal } from "../../src/agent/journal.ts";
import {
    textOutput,
    type AgentTool,
    type ToolArgs,
} from "../../src/agent/tool.ts";
import { ChatSchedules } from "../../src/app/chat-schedules.ts";
import { Approvals, MemoryApprovalLog } from "../../src/core/approvals.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import {
    PolicySource,
    Store,
    type OutboundMessage,
} from "../../src/core/ports.ts";
import { MemoryTimers } from "../../src/core/timers.ts";
import { Activities } from "../../src/executor/activity.ts";
import { AgentExecutor, ExecutorSettings } from "../../src/executor/agent.ts";
import {
    DEFAULT_CODE_SETTINGS,
    type CodeSettings,
} from "../../src/executor/code/sandbox.ts";
import {
    DEFAULT_DELEGATE_SETTINGS,
    type DelegateSettings,
} from "../../src/executor/delegate.ts";
import { Llm } from "../../src/llm.ts";
import { MemoryStore } from "../../src/store/memory.ts";
import { Toolbox } from "../../src/tools/mcp.ts";
import { recordingCalls } from "./engine-calls.ts";
import { recordingOutbox, sourceFacts } from "./ports.ts";
import { runtimeHarness } from "./runtime.ts";

/** A fake tool: `answer` gives its text for the arguments; each run is counted in `runs`. */
export interface FakeTool {
    readonly name: string;
    readonly readOnly: boolean;
    readonly answer?: (args: ToolArgs) => string;
    /** A controlled tool effect for cancellation and ordering regressions. */
    readonly run?: AgentTool["run"];
}

export interface AgentHarnessOptions {
    readonly policy: PolicyConfig;
    /** In place of `policy`, for a test that saves a new revision while the agent works. */
    readonly currentPolicy?: Effect.Effect<PolicyConfig>;
    readonly tools: ReadonlyArray<FakeTool>;
    readonly code?: CodeSettings;
    readonly delegate?: DelegateSettings;
    /** The service catalog of the prompt; none by default. */
    readonly services?: Layer.Layer<Services>;
    /** Where the agent may ask for help outside its conversation (`haumea_reach_out`); nowhere by default. */
    readonly destinations?: ReadonlyArray<Destination>;
    /** The stored scripts (`haumea_run_script`); none by default. */
    readonly scripts?: Layer.Layer<StoredScripts, unknown>;
    /**
     * The Journal and the Store, by default in memory and new for each harness. A test of a restart builds them
     * one time and gives them to two harnesses: the second one is the process after the restart.
     */
    readonly state?: Layer.Layer<Journal | Store>;
}

/** One turn of the scripted model: the parts of its answer, or the failure of the request. */
export type ScriptedTurn =
    | ReadonlyArray<Response.PartEncoded>
    | AiError.AiError;

/** Build the Executor with a scripted model (one turn's parts per entry) and fake tools, and return its parts. */
export const agentHarness = (
    script: ReadonlyArray<ScriptedTurn>,
    options: AgentHarnessOptions
) =>
    Effect.gen(function* () {
        const runs = yield* Ref.make<
            ReadonlyArray<readonly [string, ToolArgs]>
        >([]);

        const prompts = yield* Ref.make<ReadonlyArray<Prompt.Prompt>>([]);
        const sent = yield* Ref.make<ReadonlyArray<OutboundMessage>>([]);
        const turn = yield* Ref.make(0);

        const model = yield* LanguageModel.make({
            generateText: (request) =>
                Effect.gen(function* () {
                    yield* Ref.update(prompts, (all) => [
                        ...all,
                        request.prompt,
                    ]);

                    const index = yield* Ref.getAndUpdate(turn, (n) => n + 1);

                    const next: ScriptedTurn = script[index] ?? [
                        { type: "text", text: "done" },
                    ];

                    return AiError.isAiError(next)
                        ? yield* Effect.fail(next)
                        : [...next];
                }),
            streamText: () => {
                throw new Error("not used");
            },
        });

        const tools: ReadonlyArray<AgentTool> = options.tools.map((fake) => ({
            name: fake.name,
            description: fake.name,
            parameters: { type: "object", properties: {} },
            readOnlyHint: fake.readOnly,
            run: (args) =>
                Ref.update(runs, (all) => [
                    ...all,
                    [fake.name, args] as const,
                ]).pipe(
                    Effect.andThen(() =>
                        fake.run === undefined
                            ? Effect.succeed(
                                  textOutput(
                                      fake.answer?.(args) ?? `${fake.name} ok`
                                  )
                              )
                            : fake.run(args)
                    )
                ),
        }));

        const deps = Layer.mergeAll(
            Layer.succeed(Llm, { worker: model, assessor: model }),
            Layer.succeed(ExecutorSettings, {
                maxWorkers: 3,
                maxTurns: 30,
                maxResultChars: 40_000,
                compactAtTokens: 120_000,
                keepTokens: 20_000,
                prompt: prompt("worker.md"),
                code: options.code ?? DEFAULT_CODE_SETTINGS,
                delegate: options.delegate ?? DEFAULT_DELEGATE_SETTINGS,
            }),
            Layer.succeed(Toolbox, { tools }),
            Layer.succeed(PolicySource, {
                current:
                    options.currentPolicy ?? Effect.succeed(options.policy),
            }),
            Layer.mergeAll(recordingOutbox(sent), sourceFacts()),
            Approvals.layer.pipe(
                Layer.provide(MemoryApprovalLog),
                Layer.provide(MemoryTimers)
            ),
            options.state ?? Layer.mergeAll(MemoryJournal, MemoryStore),
            MemoryLessons,
            Activities.layer,
            options.services ?? Services.none,
            options.scripts ?? StoredScripts.none,
            Layer.succeed(Destinations, options.destinations ?? []),
            ChatSchedules.pipe(
                Layer.provide(Layer.mergeAll(MemoryTimers, MemoryStore))
            ),
            recordingCalls()
        );

        // The layers live in the test's scope, so the Executor's runs live as long as the test.
        const context = yield* Layer.build(
            AgentExecutor.pipe(Layer.provideMerge(deps))
        );

        const services = yield* Effect.gen(function* () {
            const driven = yield* runtimeHarness();

            return {
                executor: driven.executor,
                journal: yield* Journal,
                reports: driven.reports,
                requests: driven.others,
                approvals: yield* Approvals,
                store: yield* Store,
                lessons: yield* Lessons,
            };
        }).pipe(Effect.provideContext(context));

        return { ...services, runs, prompts, sent };
    });
