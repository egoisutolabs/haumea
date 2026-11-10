// The spec of a run: the system prompt, and the tools the agent has, the MCP tools and the host's own.
import type { CodemodeWasmModule } from "@earendil-works/pi-codemode";
import { Context, Effect } from "effect";
import type { Journal } from "../agent/journal.ts";
import type { AgentSpec, LoopHooks } from "../agent/loop.ts";
import type { AgentTool } from "../agent/tool.ts";
import type { Ticket } from "../core/models/ticket.ts";
import type { Destination } from "../core/models/destination.ts";
import { Outbox, type Store } from "../core/ports.ts";
import type { ScheduleBook } from "../core/schedule-book.ts";
import type { Toolbox } from "../tools/mcp.ts";
import { codeTool } from "./code-tool.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { GuardServices } from "./guard.ts";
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
        Effect.map(promptFor(session.ticket), (system): AgentSpec => {
            const byName = toolsByName();

            return {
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
                        journal,
                        wasm,
                        config.code
                    ),
                    scriptTool(
                        session,
                        hooksFor(session),
                        byName,
                        journal,
                        wasm,
                        config.code,
                        stored
                    ),
                    ...reachOutTools({
                        session,
                        hooks: hooksFor(session),
                        destinations,
                        journal,
                        outbox,
                        calls,
                    }),
                ],
                maxTurns: config.maxTurns,
                toolExecution: "sequential",
                maxResultChars: config.maxResultChars,
            };
        });
};
