// One process of haumea on a SQLite file, for the end-to-end tests: the real Engine, effect queue, agent runtime and
// outbox, with a scripted model and fake Source senders. A test builds a second one on the same file as a restart.
import { prompt } from "./prompts.ts";
import { Services } from "../../src/app/catalog.ts";
import { StoredScripts } from "../../src/executor/stored-scripts.ts";
import { DEFAULT_CODE_SETTINGS } from "../../src/executor/code/sandbox.ts";
import { DEFAULT_DELEGATE_SETTINGS } from "../../src/executor/delegate.ts";
import { ChatSchedules } from "../../src/app/chat-schedules.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Deferred, Effect, Layer, Ref, Schedule } from "effect";
import { LanguageModel, type Prompt, type Response } from "effect/ai";
import { Journal } from "../../src/agent/journal.ts";
import type { AgentTool } from "../../src/agent/tool.ts";
import { Approvals } from "../../src/core/approvals.ts";
import { Notices } from "../../src/app/assessment.ts";
import { runtime } from "../../src/app/runtime.ts";
import { HealthBoard } from "../../src/core/health.ts";
import { Schedules } from "../../src/app/schedules.ts";
import { OutboxLive, ReplyDelivery } from "../../src/core/outbox.ts";
import { Admitted } from "../../src/sources/inbox.ts";
import { Engine } from "../../src/core/engine.ts";
import type { Ticket } from "../../src/core/models/ticket.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import {
    Assessment,
    Assessor,
    Bindings,
    Channels,
    PolicySource,
    Store,
    type OutboundMessage,
} from "../../src/core/ports.ts";
import { AgentExecutor, ExecutorSettings } from "../../src/executor/agent.ts";
import { PollEffects } from "../../src/executor/polls.ts";
import { ExecutionEffects, QueuedExecutor } from "../../src/executor/queued.ts";
import { Activities } from "../../src/executor/activity.ts";
import { EngineCalls } from "../../src/executor/engine-calls.ts";
import { Llm } from "../../src/llm.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { Toolbox } from "../../src/tools/mcp.ts";

export const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [{ tool: "jira_create_issue", tier: "auto" }],
};

export const message: Trigger = {
    id: "m1",
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "is checkout ok?",
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-06T00:00:00Z",
};

export const accept = Assessment.Accept({
    title: "Checkout",
    scope: "Answer",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

export const ready = (id: string, text: string): Response.PartEncoded => ({
    type: "tool-call",
    id,
    name: "haumea_report",
    params: { state: "ready", text },
    providerExecuted: false,
});

/** A model turn: its parts, or a wait that never ends, as a model request that a crash cuts. */
export type Turn = ReadonlyArray<Response.PartEncoded> | "hang";

/** One process of haumea on the database file, with a scripted model. `run` starts its background work. */
export const process = (
    file: string,
    script: ReadonlyArray<Turn>,
    tools: ReadonlyArray<AgentTool> = [],
    options: {
        /** The current Policy for a recovery test. */
        readonly policy?: PolicyConfig;
        /** The state, when it is not plain SQLite on `file`: such as one that stops at a commit. */
        readonly storage?: ReturnType<typeof sqliteAt>;
        /** The worker's answer from what it was sent, in place of the script: for a run that can start anywhere. */
        readonly answer?: (
            prompt: Prompt.Prompt
        ) => ReadonlyArray<Response.PartEncoded>;
    } = {}
) =>
    Effect.gen(function* () {
        const sent = yield* Ref.make<ReadonlyArray<OutboundMessage>>([]);
        const turn = yield* Ref.make(0);
        const entered = yield* Deferred.make<void>();

        const model = yield* LanguageModel.make({
            generateText: (request) =>
                Effect.gen(function* () {
                    if (options.answer !== undefined)
                        return [...options.answer(request.prompt)];

                    const step =
                        script[yield* Ref.getAndUpdate(turn, (n) => n + 1)];

                    if (step === "hang") {
                        yield* Deferred.succeed(entered, undefined);

                        return yield* Effect.never;
                    }

                    return [...(step ?? [{ type: "text", text: "done" }])];
                }),
            streamText: () => {
                throw new Error("not used");
            },
        });

        const deps = Layer.mergeAll(
            Layer.succeed(Llm, { worker: model, assessor: model }),
            Layer.succeed(Toolbox, { tools }),
            Layer.succeed(ExecutorSettings, {
                maxWorkers: 2,
                maxTurns: 10,
                maxResultChars: 40_000,
                compactAtTokens: 120_000,
                keepTokens: 20_000,
                prompt: prompt("worker.md"),
                code: DEFAULT_CODE_SETTINGS,
                delegate: DEFAULT_DELEGATE_SETTINGS,
            }),
            Layer.succeed(PolicySource, {
                current: Effect.succeed(options.policy ?? policy),
            }),
            Layer.succeed(Assessor, { assess: () => Effect.succeed(accept) }),
            // The real outbox; only the Source senders are fake, so a message goes out through the reply effect.
            Layer.provideMerge(
                OutboxLive,
                Layer.succeed(Channels, {
                    send: (out) => Ref.update(sent, (all) => [...all, out]),
                    maxChars: () => undefined,
                    listening: () => Effect.succeed(true),
                    notes: [],
                })
            ),
            Activities.layer,
            Services.none,
            StoredScripts.none,
            Bindings.none,
            ChatSchedules,
            Schedules.layerOf([]),
            Admitted.layer,
            HealthBoard.layer,
            Approvals.layer,
            // The orchestrator's notices go nowhere here.
            Layer.succeed(Notices, { notice: () => Effect.void })
        );

        const context = yield* Layer.build(
            Layer.mergeAll(
                ExecutionEffects.layer,
                PollEffects.layer,
                ReplyDelivery.layer
            ).pipe(
                Layer.provideMerge(
                    AgentExecutor.pipe(Layer.provide(EngineCalls.fromEngine))
                ),
                Layer.provideMerge(Engine.layer),
                Layer.provideMerge(QueuedExecutor),
                Layer.provideMerge(deps),
                Layer.provideMerge(options.storage ?? sqliteAt(file))
            )
        );

        const services = yield* Effect.all({
            engine: Engine,
            store: Store,
            journal: Journal,
        }).pipe(Effect.provideContext(context));

        // The background work of main.ts, as it runs there.
        const run = runtime.pipe(Effect.provideContext(context));

        return { ...services, sent, entered, run, context };
    });

export const until = (
    read: Effect.Effect<Ticket | undefined>,
    done: (ticket: Ticket) => boolean
) =>
    read.pipe(
        Effect.repeat({
            until: (ticket) => ticket !== undefined && done(ticket),
            schedule: Schedule.spaced("20 millis"),
        }),
        Effect.timeout("10 seconds")
    );

export const database = () =>
    join(mkdtempSync(join(tmpdir(), "haumea-execution-")), "haumea.db");
