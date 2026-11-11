// The spec of a run: the system prompt, and the tools the agent has, the MCP tools and the host's own.
import type { CodemodeWasmModule } from "@earendil-works/pi-codemode";
import { Context, Effect } from "effect";
import type { Journal } from "../agent/journal.ts";
import type { AgentSpec, LoopHooks } from "../agent/loop.ts";
import type { AgentTool } from "../agent/tool.ts";
import type { Lessons } from "../core/lessons.ts";
import type { Ticket } from "../core/models/ticket.ts";
import type { Destination } from "../core/models/destination.ts";
import { Outbox, type PolicySource, type Store } from "../core/ports.ts";
import type { ScheduleBook } from "../core/schedule-book.ts";
import type { Llm } from "../llm.ts";
import type { Toolbox } from "../tools/mcp.ts";
import type { CallRecord } from "./code-calls.ts";
import { codeTool } from "./code-tool.ts";
import { delegateTool } from "./delegate-tool.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { GuardServices } from "./guard.ts";
import { lessonTools, mayLearn } from "./lesson-tools.ts";
import { reachOutTools } from "./reach-out-tool.ts";
import { reportTool } from "./report-tool.ts";
import type { ExecutorSettings } from "./runtime.ts";
import { scheduleTools } from "./schedule-tools.ts";
import { scriptTool } from "./script-tool.ts";
import type { Session } from "./session.ts";
import type { StoredScript } from "./stored-scripts.ts";
import { threadTools } from "./thread-tools.ts";
import { watchTools } from "./watch-tools.ts";

/** The spec of a session's next run. */
export const specOf = (deps: {
    readonly toolbox: Toolbox["Service"];
    /** The tools by name, read at each use. */
    readonly toolsByName: () => ReadonlyMap<string, AgentTool>;
    readonly calls: EngineCalls["Service"];
    readonly journal: Journal["Service"];
    readonly store: Store["Service"];
    readonly book: ScheduleBook["Service"];
    readonly config: ExecutorSettings["Service"];
    readonly llm: Llm["Service"];
    readonly lessons: Lessons["Service"];
    readonly policies: PolicySource["Service"];
    readonly services: Context.Context<GuardServices>;
    readonly stored: ReadonlyArray<StoredScript>;
    readonly destinations: ReadonlyArray<Destination>;
    /** The QuickJS module of `haumea_code`, loaded once for every script. */
    readonly wasm: Promise<CodemodeWasmModule>;
    readonly promptFor: (ticket: Ticket) => Effect.Effect<string>;
    readonly hooksFor: (session: Session) => LoopHooks;
}) => {
    const { toolbox, calls, journal, store, book, config, services } = deps;
    const { stored, wasm, promptFor, hooksFor, toolsByName } = deps;
    const { destinations } = deps;
    // The outbox is one of the guard's services: an approval card and an outreach go out the same way.
    const outbox = Context.get(services, Outbox);

    return (session: Session) =>
        Effect.gen(function* () {
            const system = yield* promptFor(session.ticket);
            const policy = yield* deps.policies.current;
            const byName = toolsByName();

            // The inner calls of a script or a helper are recorded as the agent's own.
            const record: CallRecord = {
                journal,
                uncertain: (cut) =>
                    calls.recordUncertain(session.ticket.id, cut),
            };

            const spec: AgentSpec = {
                system,
                tools: [
                    ...toolbox.tools,
                    reportTool(session, calls, journal),
                    ...threadTools(session, calls, store),
                    ...watchTools(session, calls, byName, (effect) =>
                        Effect.provide(effect, services)
                    ),
                    ...scheduleTools(session, book),
                    codeTool(
                        session,
                        hooksFor(session),
                        byName,
                        record,
                        wasm,
                        config.code
                    ),
                    scriptTool(
                        session,
                        hooksFor(session),
                        byName,
                        record,
                        wasm,
                        config.code,
                        stored
                    ),
                    delegateTool({
                        session,
                        hooks: hooksFor(session),
                        tools: byName,
                        ...record,
                        model: deps.llm.worker,
                        settings: config.delegate,
                        maxResultChars: config.maxResultChars,
                    }),
                    ...reachOutTools({
                        session,
                        hooks: hooksFor(session),
                        destinations,
                        journal,
                        outbox,
                        calls,
                    }),
                    ...(mayLearn(policy, session.ticket)
                        ? lessonTools({
                              session,
                              hooks: hooksFor(session),
                              lessons: deps.lessons,
                              owned: calls.owned,
                          })
                        : []),
                ],
                maxTurns: config.maxTurns,
                toolExecution: "sequential",
                maxResultChars: config.maxResultChars,
            };

            return spec;
        });
};
