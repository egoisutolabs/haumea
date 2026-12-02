// An Engine test harness: the Engine on an in-memory Store, with an assessor whose answer and in-flight work the test
// sets, a recording Executor, and a Store whose list of Tickets can answer a stale snapshot. Timers fire through the
// production handlers.
import { recordingOutbox, sourceFacts } from "./ports.ts";
import { Effect, Layer, Ref } from "effect";
import {
    approvalHandlers,
    Approvals,
    MemoryApprovalLog,
} from "../../src/core/approvals.ts";
import { MemoryJournal } from "../../src/agent/journal.ts";
import type { AgentTool } from "../../src/agent/tool.ts";
import { EffectQueue, MemoryEffects } from "../../src/core/effects.ts";
import { ToolGates, type CallGates } from "../../src/executor/tool/gates.ts";
import { POLL, pollHandlers, PollEffects } from "../../src/executor/polls.ts";
import { Toolbox } from "../../src/tools/mcp.ts";
import {
    armSchedules,
    scheduleHandlers,
    Schedules,
} from "../../src/app/schedules.ts";
import type { Schedule } from "../../src/core/models/schedule.ts";
import { Admitted } from "../../src/sources/inbox.ts";
import {
    chatScheduleHandlers,
    ChatSchedules,
} from "../../src/app/chat-schedules.ts";
import { ScheduleBook } from "../../src/core/schedule-book.ts";
import { Engine, engineHandlers } from "../../src/core/engine.ts";
import { combine } from "../../src/core/handlers.ts";
import { type Ticket, isOpen } from "../../src/core/models/ticket.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import {
    Bindings,
    Assessment,
    AssessorError,
    Assessor,
    PolicySource,
    Store,
    type Candidate,
    type OutboundMessage,
} from "../../src/core/ports.ts";
import { fireDue, MemoryTimers, Timers } from "../../src/core/timers.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { MemoryStore } from "../../src/store/memory.ts";
import { recordingExecutor, type ExecutorHooks } from "./executor.ts";
import { testEngine } from "./engine.ts";

/** What a test changes in the harness. */
export interface HarnessOptions {
    /** Hooks of the recording Executor. By default, it records the Inputs given to each Ticket in `started`. */
    readonly executor?: ExecutorHooks;
    /** In place of the settable answer: each assessment runs this, such as an assessor that fails. */
    readonly assess?: (
        candidate: Candidate,
        answer: Assessment
    ) => Effect.Effect<Assessment, AssessorError>;
    /** What the assessor does when the Engine cuts an assessment for time. */
    readonly expired?: Effect.Effect<void>;
    /** The Store adapter, by default in memory (`MemoryStore`). */
    readonly storage?: Layer.Layer<Store, unknown>;
    /** A wrapper of the Store, such as one that fails or counts calls. */
    readonly store?: (store: Store["Service"]) => Store["Service"];
    /** The tools a watch can poll (`haumea_watch`). */
    readonly tools?: ReadonlyArray<AgentTool>;
    /** The gates of a watch's poll, such as a plugin's hooks. */
    readonly gates?: CallGates | undefined;
    /** The schedules of the config. */
    readonly schedules?: ReadonlyArray<Schedule>;
    /** Which Thread a Ticket opened on a Trigger owns (a Source's `binds`). */
    readonly ownThread?: (trigger: Trigger) => string | undefined;
}

/**
 * The Store of a harness that names none. `HAUMEA_TEST_STORE=sqlite` (`pnpm test:sqlite`) runs every Engine suite on
 * SQLite, each harness on its own database in memory, so the suites also prove their rules under real
 * transactions that roll back. The memory Store does not roll back.
 */
const defaultStorage = () =>
    process.env["HAUMEA_TEST_STORE"] === "sqlite"
        ? sqliteAt(":memory:")
        : MemoryStore;

/**
 * The Engine with fakes. `assessing` runs inside each assessment, before the Eval's decision commits. `stale`,
 * when set, is what the Store's list of Tickets answers: a snapshot older than the Tickets themselves. `policy` is
 * the current Policy, which a test can change. `fire(at)` fires the timers due at `at` (default: every timer)
 * through the production handlers; a timer kind with no handler fails the test.
 */
export const engineHarness = (
    first: PolicyConfig,
    answer: Assessment,
    options: HarnessOptions = {}
) =>
    Effect.gen(function* () {
        const policy = yield* Ref.make(first);
        const assessment = yield* Ref.make<Assessment>(answer);
        const assessed = yield* Ref.make<ReadonlyArray<Candidate>>([]);
        const assessing = yield* Ref.make<Effect.Effect<void>>(Effect.void);

        const stale = yield* Ref.make<ReadonlyArray<Ticket> | undefined>(
            undefined
        );

        const sent = yield* Ref.make<ReadonlyArray<OutboundMessage>>([]);
        const started = yield* Ref.make<ReadonlyArray<string>>([]);
        const wrap = options.store ?? ((store: Store["Service"]) => store);

        const staleList = Layer.effect(
            Store,
            Effect.map(Store, (inner) => {
                const store = wrap(inner);

                // The passes list the open Tickets; a stale list still names a Ticket that ended since.
                return {
                    ...store,
                    tickets: Effect.flatMap(Ref.get(stale), (snapshot) =>
                        snapshot === undefined
                            ? store.tickets
                            : Effect.succeed(snapshot)
                    ),
                    openTickets: Effect.flatMap(Ref.get(stale), (snapshot) =>
                        snapshot === undefined
                            ? store.openTickets
                            : Effect.succeed(snapshot.filter(isOpen))
                    ),
                };
            })
        ).pipe(Layer.provide(options.storage ?? defaultStorage()));

        const fakes = Layer.mergeAll(
            Layer.succeed(PolicySource, { current: Ref.get(policy) }),
            Layer.succeed(Assessor, {
                assess: (candidate) =>
                    Ref.update(assessed, (all) => [...all, candidate]).pipe(
                        Effect.andThen(Effect.flatten(Ref.get(assessing))),
                        Effect.andThen(Ref.get(assessment)),
                        Effect.flatMap((current) =>
                            options.assess === undefined
                                ? Effect.succeed(current)
                                : options.assess(candidate, current)
                        )
                    ),
                expired: options.expired ?? Effect.void,
            }),
            Layer.mergeAll(recordingOutbox(sent), sourceFacts()),
            recordingExecutor(
                options.executor ?? {
                    start: (ticket) =>
                        Ref.update(started, (all) => [...all, ticket.id]),
                }
            ),
            staleList,
            MemoryEffects,
            Approvals.layer.pipe(
                Layer.provide(MemoryApprovalLog),
                Layer.provideMerge(MemoryTimers)
            )
        );

        const context = yield* Layer.build(
            Layer.mergeAll(PollEffects.layer, ChatSchedules).pipe(
                Layer.provideMerge(Engine.layer),
                Layer.provideMerge(
                    Layer.mergeAll(
                        fakes,
                        MemoryJournal,
                        Layer.succeed(Toolbox, { tools: options.tools ?? [] }),
                        options.gates === undefined
                            ? Layer.empty
                            : Layer.succeed(ToolGates, options.gates),
                        Schedules.layerOf(options.schedules ?? []),
                        Layer.succeed(Bindings, {
                            ownThread: options.ownThread ?? (() => undefined),
                        }),
                        Admitted.layer
                    )
                )
            )
        );

        const { engine, store, timers, approvals, book } = yield* Effect.all({
            engine: Engine,
            store: Store,
            timers: Timers,
            approvals: Approvals,
            book: ScheduleBook,
        }).pipe(Effect.provideContext(context));

        const handlers = yield* Effect.all([
            engineHandlers,
            approvalHandlers,
            pollHandlers,
            scheduleHandlers,
            chatScheduleHandlers,
        ]).pipe(Effect.flatMap(combine), Effect.provideContext(context));

        /** Arm the schedules' timers, as the runtime does at start. */
        const armed = armSchedules.pipe(Effect.provideContext(context));

        // Run the queued polls of watches once, as the effect runner would.
        const poll = Effect.gen(function* () {
            const queue = yield* EffectQueue;
            const handler = handlers.effects.get(POLL);

            for (const row of yield* queue.rows(POLL, 100)) {
                yield* handler?.run(row.payload, row.key, 0) ?? Effect.void;
                yield* queue.complete(row);
            }
        }).pipe(Effect.orDie, Effect.provideContext(context));

        const fire = (at: number = Number.MAX_SAFE_INTEGER) =>
            fireDue(handlers.timers, at).pipe(
                Effect.provideContext(context),
                Effect.flatMap((unknown) =>
                    unknown.length === 0
                        ? Effect.void
                        : Effect.die(
                              new Error(`no handler for ${unknown.join(", ")}`)
                          )
                )
            );

        return {
            engine: testEngine(engine, store),
            raw: engine,
            // Everything the harness built, for a test of a part that reads the same records (the dashboard).
            context,
            store,
            timers,
            approvals,
            fire,
            poll,
            armed,
            book,
            policy,
            started,
            sent,
            assessment,
            assessing,
            assessed,
            stale,
        };
    });
