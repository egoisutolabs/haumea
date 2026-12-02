// Dependencies for constructing the Ticket application's host tools. The agent loop knows none of them.
import type { CodemodeWasmModule } from "@earendil-works/pi-codemode";
import type { Journal } from "../../agent/journal.ts";
import type { LoopHooks } from "../../agent/loop.ts";
import type { AgentTool } from "../../agent/tool.ts";
import type { Lessons } from "../../core/lessons.ts";
import type { Destination } from "../../core/models/destination.ts";
import type { PolicyConfig } from "../../core/policy/config.ts";
import type { Outbox, Store } from "../../core/ports.ts";
import type { ScheduleBook } from "../../core/schedule-book.ts";
import type { Llm } from "../../llm.ts";
import type { PluginAgent } from "../../plugins/agent.ts";
import type { PluginSkill } from "../../plugins/skills.ts";
import type { EngineCalls } from "../engine-calls.ts";
import type { Guard } from "../guard.ts";
import type { ExecutorSettings } from "../runtime.ts";
import type { Session } from "../session.ts";
import type { StoredScript } from "../stored-scripts.ts";

/** What the host tools are built on, the same for every session. */
export interface HostToolServices {
    readonly calls: EngineCalls["Service"];
    readonly journal: Journal["Service"];
    readonly store: Store["Service"];
    readonly book: ScheduleBook["Service"];
    readonly config: ExecutorSettings["Service"];
    readonly llm: Llm["Service"];
    readonly lessons: Lessons["Service"];
    /** The tool guard, for a host tool that asks about a call of another tool. */
    readonly guard: Guard;
    /** Where `haumea_reach_out` puts its message. */
    readonly outbox: Outbox["Service"];
    /** The skills of the setup, for `haumea_skill`. */
    readonly skills: ReadonlyArray<PluginSkill>;
    /** The helper agent kinds of the plugins, for `haumea_delegate`. */
    readonly agents: ReadonlyArray<PluginAgent>;
    readonly stored: ReadonlyArray<StoredScript>;
    readonly destinations: ReadonlyArray<Destination>;
    readonly wasm: Promise<CodemodeWasmModule>;
}

/** What the host tools of one session are built on: the shared services and the session's own parts. */
export interface HostToolContext extends HostToolServices {
    readonly session: Session;
    readonly hooks: LoopHooks;
    readonly tools: ReadonlyMap<string, AgentTool>;
    readonly policy: PolicyConfig;
}
