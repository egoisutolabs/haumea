// Build and drive one scoped Engine process of a test: the memory services and observations that survive a
// restart, the scripted edges with the real plugin tools and gates, and the process itself.
import { Effect, Layer } from "effect";
import { join } from "node:path";
import {
    type CallIntent,
    Journal,
    MemoryJournal,
} from "../../../agent/journal.ts";
import {
    LiveText,
    type LiveTexts,
    liveTexts,
} from "../../../agent/live-text.ts";
import type { AgentTool, ToolOutput } from "../../../agent/tool.ts";
import { Notices } from "../../../app/assessment.ts";
import { Services } from "../../../app/catalog.ts";
import { ChatSchedules } from "../../../app/chat-schedules.ts";
import { PACKAGE_ROOT } from "../../../app/home.ts";
import { runtime } from "../../../app/runtime.ts";
import { Schedules } from "../../../app/schedules.ts";
import {
    ApprovalLog,
    type ApprovalRequest,
    Approvals,
    MemoryApprovalLog,
} from "../../../core/approvals.ts";
import { EffectQueue, MemoryEffects } from "../../../core/effects.ts";
import { Engine } from "../../../core/engine.ts";
import { HealthBoard } from "../../../core/health.ts";
import { MemoryLessons } from "../../../core/lessons.ts";
import {
    MemoryReceipts,
    OutboxLive,
    ReplyDelivery,
} from "../../../core/outbox.ts";
import type { PolicyConfig } from "../../../core/policy/config.ts";
import {
    Assessment,
    Assessor,
    Bindings,
    Channels,
    type OutboundMessage,
    PolicySource,
    Store,
} from "../../../core/ports.ts";
import { MemoryTimers } from "../../../core/timers.ts";
import { Activities } from "../../../executor/activity.ts";
import { AgentExecutor, ExecutorSettings } from "../../../executor/agent.ts";
import { DEFAULT_CODE_SETTINGS } from "../../../executor/code/sandbox.ts";
import { DEFAULT_DELEGATE_SETTINGS } from "../../../executor/delegate.ts";
import { EngineCalls } from "../../../executor/engine-calls.ts";
import { PollEffects } from "../../../executor/polls.ts";
import { ExecutionEffects, QueuedExecutor } from "../../../executor/queued.ts";
import { StoredScripts } from "../../../executor/stored-scripts.ts";
import { ToolGates } from "../../../executor/tool/gates.ts";
import { Llm } from "../../../llm.ts";
import { Admitted } from "../../../sources/inbox.ts";
import { MemoryStore } from "../../../store/memory.ts";
import { Toolbox } from "../../../tools/mcp.ts";
import type { LoadedPlugin } from "../../loaded.ts";
import { pluginGates } from "../../gates.ts";
import { temporaryDataRoot } from "../../data.ts";
import { PluginServing } from "../../lifecycle.ts";
import { Plugins } from "../../load.ts";
import { PluginNotes } from "../../notes.ts";
import { Skills } from "../../skills.ts";
import { pluginSetLoaded } from "../load.ts";
import { standIns } from "../stand-in.ts";
import { TICKET_ID, ticketMessage, ticketModel } from "./script.ts";
import type {
    RunTicketOptions,
    TicketCut,
    TicketInvocation,
    TicketScript,
} from "../ticket.ts";

// Memory services and observations that survive a harness process restart.

/** Build state once. Memory transactions serialize writes but do not roll back. */
export const ticketState = Effect.gen(function* () {
    const context = yield* Layer.build(
        Layer.mergeAll(
            MemoryStore,
            MemoryJournal,
            MemoryEffects,
            MemoryTimers,
            MemoryReceipts,
            MemoryApprovalLog,
            MemoryLessons
        )
    );

    const journal = yield* Journal.pipe(Effect.provideContext(context));
    const log = yield* ApprovalLog.pipe(Effect.provideContext(context));
    const intents = new Map<string, CallIntent>();
    const outcomes = new Map<string, ToolOutput>();
    const approvals = new Map<string, ApprovalRequest>();
    const calls: Array<TicketInvocation> = [];
    const messages: Array<OutboundMessage> = [];
    // The system prompt of each model turn, in order: a test reads what the worker was told.
    const systems: Array<string> = [];
    // One data root for every process of the test, so a restart finds what the first process stored.
    const dataRoot = temporaryDataRoot();

    // What a person who watches the Ticket would have read while tools ran: each progress line, in order.
    const progress: Array<string> = [];
    const texts = liveTexts();

    const live: LiveTexts = {
        ...texts,
        append: (key, delta) => {
            progress.push(delta);
            texts.append(key, delta);
        },
    };

    return {
        systems,
        dataRoot,
        progress,
        live,
        context,
        journal,
        log,
        intents,
        outcomes,
        approvals,
        calls,
        messages,
    };
});

/** Shared services and observations of one test. */
export type TicketState = Effect.Success<typeof ticketState>;

/** Wrap only Journal boundaries and Approval recording; every operation still uses its real memory adapter. */
export const ticketRecords = (
    state: TicketState,
    stopAt: TicketCut | undefined
) => {
    let stoppedAt: TicketCut | undefined;

    const stop = (callId: string, at: TicketCut["at"]) =>
        Effect.suspend(() => {
            if (stopAt?.callId !== callId || stopAt.at !== at)
                return Effect.void;
            stoppedAt = stopAt;

            return Effect.never;
        });

    const journal: Journal["Service"] = {
        ...state.journal,
        begin: (intent) =>
            state.journal.begin(intent).pipe(
                Effect.tap(() =>
                    Effect.sync(() => state.intents.set(intent.id, intent))
                ),
                Effect.andThen(stop(intent.id, "intent"))
            ),
        finish: (id, output) =>
            stop(id, "outcome").pipe(
                Effect.andThen(state.journal.finish(id, output)),
                Effect.tap(() =>
                    Effect.sync(() => state.outcomes.set(id, output))
                )
            ),
    };

    const log: ApprovalLog["Service"] = {
        ...state.log,
        put: (request) =>
            state.log
                .put(request)
                .pipe(
                    Effect.tap(() =>
                        Effect.sync(() =>
                            state.approvals.set(request.id, request)
                        )
                    )
                ),
    };

    return { journal, log, stopped: () => stoppedAt };
};

// Assemble the scripted edges and the real plugin tools and gates of one test process.

/** Use the serving loader's tools and gates. Only model, assessment and Source delivery are scripted. */
export const ticketDeps = (
    state: TicketState,
    plugins: ReadonlyArray<LoadedPlugin>,
    model: Llm["Service"]["worker"],
    options: RunTicketOptions
) =>
    Layer.mergeAll(
        Layer.succeed(Plugins, plugins),
        Layer.succeed(PluginNotes, plugins),
        Layer.succeed(LiveText, state.live),
        Layer.succeed(
            Skills,
            plugins.flatMap((plugin) => plugin.skills ?? [])
        ),
        Layer.succeed(ToolGates, pluginGates(plugins)),
        Layer.succeed(Llm, { worker: model, assessor: model }),
        Layer.succeed(Toolbox, {
            tools: plugins
                .flatMap((plugin) => plugin.tools)
                .map((tool): AgentTool => ({
                    ...tool,
                    run: (args, call) =>
                        Effect.gen(function* () {
                            if (call === undefined)
                                throw new Error(
                                    "A Ticket tool call needs an id."
                                );
                            const index = state.calls.length;

                            const invoked: TicketInvocation = {
                                id: call.id,
                                tool: tool.name,
                                args,
                            };

                            state.calls.push(invoked);
                            const output = yield* tool.run(args, call);
                            state.calls[index] = { ...invoked, output };

                            return output;
                        }),
                })),
        }),
        Layer.succeed(ExecutorSettings, {
            maxWorkers: 1,
            maxTurns: Math.max(options.turns.length + 1, 30),
            maxResultChars: 40_000,
            compactAtTokens: 120_000,
            keepTokens: 20_000,
            prompt: join(PACKAGE_ROOT, "prompts", "worker.md"),
            code: DEFAULT_CODE_SETTINGS,
            delegate: DEFAULT_DELEGATE_SETTINGS,
        }),
        Layer.succeed(PolicySource, {
            current: Effect.succeed<PolicyConfig>({
                mode: "observe",
                rules: [],
                tools: options.policy.tools,
                sources: {
                    test: {
                        allowed: [{ id: "person" }],
                        bots: [],
                        admission: {},
                    },
                },
            }),
        }),
        Layer.succeed(Assessor, {
            assess: () =>
                Effect.succeed(
                    Assessment.Accept({
                        title: "Plugin test",
                        scope: options.text ?? "Test the plugin.",
                        rules: [],
                        acknowledgement: "",
                        reason: "The test person asked.",
                    })
                ),
        }),
        Layer.provideMerge(
            OutboxLive,
            Layer.succeed(Channels, {
                send: (message) =>
                    Effect.sync(() => {
                        state.messages.push(message);
                    }),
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
        Layer.succeed(Notices, { notice: () => Effect.void })
    );

/**
 * The plugins with `layer` in place of their own: serving opens each plugin's host as it always does, and the
 * host then builds the test's Layer. A plugin with no Layer of its own is opened too, so its parts get the fake.
 */
const withLayer = (
    plugins: ReadonlyArray<LoadedPlugin>,
    layer: RunTicketOptions["layer"]
): ReadonlyArray<LoadedPlugin> =>
    layer === undefined
        ? plugins
        : plugins.map((plugin) =>
              plugin.hosts === undefined
                  ? plugin
                  : {
                        ...plugin,
                        hosts: plugin.hosts.map((host) => ({
                            ...host,
                            opens: true,
                            open: (replacement) =>
                                host.open(replacement ?? layer),
                        })),
                    }
          );

// Build and drive one scoped Engine process on a test's shared state.

/** Run until a final Report and drained effects, or a named Journal boundary. Closing the scope stops all fibers. */
export const ticketProcess = (
    state: TicketState,
    options: RunTicketOptions,
    script: TicketScript,
    process: number
) =>
    Effect.gen(function* () {
        // A plugin that does not load fails the test with the loader's own message, not with a wrapper's.
        const given = [
            ...(options.plugin === undefined ? [] : [options.plugin]),
            ...(options.plugins ?? []),
        ];

        if (given.length === 0)
            return yield* Effect.fail(
                new Error(
                    "runTicket needs `plugin` or `plugins`: the plugin, or the plugins, to run the Ticket with."
                )
            );

        const loaded = yield* pluginSetLoaded(given, {
            ...options,
            dataRoot: options.dataRoot ?? state.dataRoot(),
        }).pipe(Effect.mapError((error) => new Error(error.message)));

        const plugins = yield* Effect.try({
            try: () => [
                ...withLayer(loaded, options.layer),
                ...standIns(options.tools, loaded),
            ],
            catch: (cause) =>
                cause instanceof Error ? cause : new Error(String(cause)),
        });

        const scripted = yield* ticketModel(
            script,
            process,
            (system) => state.systems.push(system),
            plugins.flatMap((plugin) => plugin.tools.map((tool) => tool.name))
        );

        const records = ticketRecords(state, script.stopAt);

        const storage = Layer.mergeAll(
            Layer.succeedContext(state.context),
            Layer.succeed(Journal, records.journal),
            Layer.succeed(ApprovalLog, records.log)
        );

        // The wrappers must override the shared services in both the runtime and its dependencies.
        const context = yield* Layer.build(
            Layer.mergeAll(
                ExecutionEffects.layer,
                PollEffects.layer,
                ReplyDelivery.layer,
                PluginServing
            ).pipe(
                Layer.provideMerge(
                    AgentExecutor.pipe(Layer.provide(EngineCalls.fromEngine))
                ),
                Layer.provideMerge(Engine.layer),
                Layer.provideMerge(QueuedExecutor),
                Layer.provideMerge(
                    ticketDeps(state, plugins, scripted.model, {
                        ...options,
                        turns: script.turns,
                    })
                ),
                Layer.provideMerge(storage)
            )
        );

        return yield* Effect.gen(function* () {
            const engine = yield* Engine;
            const store = yield* Store;
            const approvals = yield* Approvals;
            const queue = yield* EffectQueue;

            const before =
                (yield* store.ticket(TICKET_ID))?.reports.length ?? 0;

            const answered = new Set<string>();
            yield* runtime;

            if (process === 0)
                yield* engine.receive(
                    ticketMessage(options.text ?? "Test the plugin.")
                );

            while (true) {
                const failure = scripted.failure();

                if (failure !== undefined) throw failure;
                const cut = records.stopped();

                if (cut !== undefined) return cut;

                for (const request of yield* approvals.pending) {
                    if (answered.has(request.id)) continue;
                    const answer = options.answerApproval;

                    if (answer === undefined)
                        throw new Error(
                            `Approval ${request.id} needs answerApproval.`
                        );

                    const verdict = yield* Effect.try(() => answer(request));

                    answered.add(request.id);
                    yield* engine.receive({
                        ...ticketMessage(`Answer ${request.id}`),
                        id: `answer:${request.id}`,
                        approval: { approvalId: request.id, verdict },
                    });
                }

                const ticket = yield* store.ticket(TICKET_ID);

                if (
                    ticket !== undefined &&
                    ticket.reports.length > before &&
                    ticket.reports.at(-1)?.state !== "progress" &&
                    (yield* queue.listed).length === 0
                ) {
                    if (script.stopAt !== undefined)
                        throw new Error(
                            `The Ticket finished before cut ${script.stopAt.callId}.`
                        );

                    return undefined;
                }

                yield* Effect.sleep("5 millis");
            }
        }).pipe(Effect.provideContext(context));
    });
