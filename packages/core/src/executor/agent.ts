// The agent runtime: one agent session for each Ticket, bound to the Ticket's current Assignment. `AgentExecutor`
// shows what a runtime is made of; `agentCommands` are the three things it does for the Engine: launch a session,
// deliver Inputs to it, and halt it. `sessionSpec` is what a session's next run gets.
import { Effect, FiberMap, Layer } from "effect";
import { readFileSync } from "node:fs";
import type { AgentSpec, LoopHooks } from "../agent/loop.ts";
import { type LiveTexts, LiveText } from "../agent/live-text.ts";
import type { AgentTool } from "../agent/tool.ts";
import { type Ticket, currentAssignment } from "../core/models/ticket.ts";
import {
    PolicySource,
    type Input,
    Store,
    Channels,
    Outbox,
} from "../core/ports.ts";
import { Plugins } from "../plugins/load.ts";
import { PluginNotes } from "../plugins/notes.ts";
import { Skills } from "../plugins/skills.ts";
import { Toolbox } from "../tools/mcp.ts";
import { Journal } from "../agent/journal.ts";
import type { Assignment } from "../core/models/assignment.ts";
import { Services } from "../app/catalog.ts";
import { Destinations } from "../app/destinations.ts";
import { Lessons } from "../core/lessons.ts";
import { ScheduleBook } from "../core/schedule-book.ts";
import { Llm } from "../llm.ts";
import type { HostToolServices, HostToolContext } from "./host/tool-context.ts";
import type { HostToolCatalog } from "./host/tool-catalog.ts";
import { type Session, type Sessions, newSessions } from "./session.ts";
import { deliverInputs } from "./drive.ts";
import { interruptCutCalls, recoverCutCalls } from "./reconcile.ts";
import { newRecoveryLock, type RecoveryLock } from "./recovery-lock.ts";
import { type Uncertain, AgentRuntime, ExecutorSettings } from "./runtime.ts";
import { Activities } from "./activity.ts";
import { quickJs } from "./code/sandbox.ts";
import { EngineCalls } from "./engine-calls.ts";
import { boundGuard, type GuardServices } from "./guard.ts";
import { sessionHooks } from "./hooks.ts";
import { hostTools } from "./host/tools.ts";
import { newSystemPrompt } from "./prompt.ts";
import { workerSlots } from "./slots.ts";
import { StoredScripts } from "./stored-scripts.ts";
import { ToolGates } from "./tool/gates.ts";

/** The runtime service, its settings and uncertain calls. */
export { AgentRuntime, ExecutorSettings, type Uncertain } from "./runtime.ts";

/** The messages for calls interrupted or never started. */
export { INTERRUPTED, NOT_RUN } from "./reconcile.ts";

/** Failure messages and retry limits used by the runtime. */
export {
    failureText,
    resumeNote,
    TRANSIENT_BACKOFF,
    TRANSIENT_TRIES,
} from "./run-failures.ts";

/** The agent runtime on the Effect agent loop. */
export const AgentExecutor = Layer.effect(
    AgentRuntime,
    Effect.gen(function* () {
        const config = yield* ExecutorSettings;
        const journal = yield* Journal;
        const store = yield* Store;
        const calls = yield* EngineCalls;
        const llm = yield* Llm;
        const toolbox = yield* Toolbox;
        const policies = yield* PolicySource;
        const gates = yield* ToolGates;
        const lessons = yield* Lessons;
        const stored = (yield* StoredScripts).all;
        const destinations = yield* Destinations;

        // The services of this layer, kept for work that runs after the layer is built: the guard reads the Policy
        // and the Approvals from them.
        const guard = boundGuard(yield* Effect.context<GuardServices>());
        // The plugins' parts that the prompt and the host tools read, taken one time by name.
        const skills = yield* Skills;

        // The tools by name, read at each use: a tool server that connected after the start has its tools here.
        const toolsByName = () =>
            new Map(toolbox.tools.map((tool) => [tool.name, tool]));

        // State of this runtime: the worker slots, the fiber of each Ticket's runs, and the recovery locks.
        const slots = yield* workerSlots(config.maxWorkers);
        const runs = yield* FiberMap.make<string>();
        const lock = newRecoveryLock();

        // 1. Sessions. A new session reads the transcript only after every tool call in it has a result.
        const sessions = newSessions({
            journal,
            activities: yield* Activities,
            runs,
            recoverCutCalls: (ticket) =>
                recoverCutCalls(
                    {
                        journal,
                        store,
                        calls,
                        guard,
                        gates,
                        toolsByName,
                        hostTools,
                        config,
                        lock,
                    },
                    ticket
                ),
        });

        const live = yield* LiveText;

        // 2. The host's part of each turn of a session: permission for a call, its run, the Journal.
        const hooksFor = (session: Session) =>
            sessionHooks(
                {
                    sessions,
                    store,
                    journal,
                    calls,
                    llm,
                    slots,
                    guard,
                    gates,
                    hostTools,
                    config,
                    live,
                },
                session
            );

        // 3. What a run of a session gets: the system prompt, the tool servers' tools and the host tools.
        const specDeps: SpecDeps = {
            config,
            toolbox,
            toolsByName,
            policies,
            hooksFor,
            hostTools,
            live,
            promptFor: newSystemPrompt({
                basePrompt: readFileSync(config.prompt, "utf8"),
                toolbox,
                policies,
                lessons,
                catalog: (yield* Services).all,
                stored,
                destinations,
                notes: (yield* Channels).notes,
                pluginNotes: yield* PluginNotes,
                skills,
            }),
            hostToolServices: {
                calls,
                journal,
                store,
                book: yield* ScheduleBook,
                config,
                llm,
                lessons,
                guard,
                outbox: yield* Outbox,
                skills,
                agents: (yield* Plugins).flatMap(
                    (plugin) => plugin.agents ?? []
                ),
                stored,
                destinations,
                // The QuickJS module of `haumea_code`, loaded once for every script.
                wasm: quickJs(),
            },
        };

        // 4. The runs of a session on its Inputs.
        const runDeps = {
            sessions,
            journal,
            runs,
            calls,
            llm,
            slots,
            config,
            lock,
            hooksFor,
            specFor: (session: Session) => sessionSpec(specDeps, session),
        };

        return agentCommands({
            sessions,
            journal,
            store,
            lock,
            deliverInputs: (session, inputs, onceQueued) =>
                deliverInputs(runDeps, session, inputs, onceQueued),
        });
    })
);

/** Launch, deliver and halt: bind, feed or stop a session without taking over another Assignment's work. */
export const agentCommands = (deps: {
    readonly sessions: Sessions;
    readonly journal: Journal["Service"];
    readonly store: Store["Service"];
    readonly lock: RecoveryLock;
    /** Put Inputs in the session's inbox and start its runs (`drive.ts`). */
    readonly deliverInputs: (
        session: Session,
        inputs: ReadonlyArray<Input>,
        onceQueued: Effect.Effect<void>
    ) => Effect.Effect<void>;
}): AgentRuntime["Service"] => {
    const { sessions, journal, store } = deps;

    const launch = (ticket: Ticket, assignment: Assignment) =>
        Effect.map(
            sessions.bind(ticket, assignment.id),
            (bound) => bound.uncertain
        );

    const deliver = (
        ticket: Ticket,
        assignmentId: string,
        inputs: ReadonlyArray<Input>,
        onceQueued: Effect.Effect<void> = Effect.void
    ) =>
        Effect.gen(function* () {
            const current = sessions.get(ticket.id);

            if (current !== undefined && current.assignmentId !== assignmentId)
                return false;

            // After a restart, a session that waited (no new Assignment) is bound again here.
            const { session } = yield* sessions.bind(ticket, assignmentId);

            yield* deps.deliverInputs(session, inputs, onceQueued);

            return true;
        });

    const halt = (
        ticketId: string,
        assignmentId: string,
        record: (cut: ReadonlyArray<Uncertain>) => Effect.Effect<void> = () =>
            Effect.void
    ) =>
        Effect.gen(function* () {
            const ticket = yield* store.ticket(ticketId);
            const session = sessions.get(ticketId);

            const isCurrent =
                ticket !== undefined &&
                currentAssignment(ticket)?.id === assignmentId;

            // An old halt may stop its own session, but never the replacement's session.
            // A current stop also cancels an older session whose replacement has not launched yet.
            if (
                session !== undefined &&
                (session.assignmentId === assignmentId || isCurrent)
            )
                yield* sessions.drop(ticketId);

            return yield* interruptCutCalls({
                journal,
                lock: deps.lock,
                ticketId,
                record,
                owner: { store, assignmentId },
            });
        });

    return { launch, deliver, halt };
};

/** What the spec of a run reads. */
export interface SpecDeps {
    readonly config: Pick<
        ExecutorSettings["Service"],
        "maxTurns" | "maxResultChars"
    >;
    readonly toolbox: Toolbox["Service"];
    readonly toolsByName: () => ReadonlyMap<string, AgentTool>;
    readonly policies: PolicySource["Service"];
    readonly promptFor: (ticket: Ticket) => Effect.Effect<string>;
    readonly hooksFor: (session: Session) => LoopHooks;
    readonly hostTools: HostToolCatalog<HostToolContext>;
    /** What the host tools are built on, the same for every session. */
    readonly hostToolServices: HostToolServices;
    readonly live: LiveTexts;
}

/** The spec of a session's next run. Tool servers and the current Policy are read again for each run. */
export const sessionSpec = (
    deps: SpecDeps,
    session: Session
): Effect.Effect<AgentSpec> =>
    Effect.gen(function* () {
        const system = yield* deps.promptFor(session.ticket);

        const hostTools = deps.hostTools.build({
            ...deps.hostToolServices,
            session,
            hooks: deps.hooksFor(session),
            tools: deps.toolsByName(),
            policy: yield* deps.policies.current,
        });

        return {
            system,
            tools: [...deps.toolbox.tools, ...hostTools],
            maxTurns: deps.config.maxTurns,
            toolExecution: "sequential",
            maxResultChars: deps.config.maxResultChars,
            // A person may watch the Ticket's agent write. Its helper agents get no target.
            live: deps.live.on
                ? { texts: deps.live, key: session.ticket.id }
                : undefined,
        };
    });
