// The Ticket application's built-in tools: each group registers its factory and execution rules together.
// Guards, recovery and evidence use this catalog even when a session omits a conditional tool. The delegation tool
// is bound here to the session, the plugin helpers and the durable call services.
import { SKILL_TOOL, skillTools } from "../skill-tool.ts";
import { type CallRecord, codeTool, type ScriptHost } from "../code/tool.ts";
import { delegateTool } from "../delegate.ts";
import {
    CODE_TOOL,
    DELEGATE_TOOL,
    FOLLOW_TOOL,
    FORGET_TOOL,
    HANDBACK_TOOL,
    REACH_OUT_TOOL,
    REMEMBER_TOOL,
    REPORT_TOOL,
    RUN_SCRIPT_TOOL,
    SCHEDULE_CANCEL_TOOL,
    SCHEDULE_TOOL,
    SCHEDULES_TOOL,
    THREAD_TOOL,
    UNRELATED_TOOL,
    WATCH_CANCEL_TOOL,
    WATCH_TOOL,
} from "./tool.ts";
import type { HostToolContext } from "./tool-context.ts";
import { hostToolCatalog, type HostToolCatalog } from "./tool-catalog.ts";
import { lessonTools, mayLearn } from "../lesson-tools.ts";
import { reachOutTools } from "../reach-out-tool.ts";
import { reportTool } from "../report-tool.ts";
import { scheduleTools } from "../schedule-tools.ts";
import { scriptTool } from "../script-tool.ts";
import { threadTools } from "../thread-tools.ts";
import { watchTools } from "../watch-tools.ts";

const record = (context: HostToolContext): CallRecord => ({
    journal: context.journal,
    hostTools: hostTools.names,
    uncertain: (cut) =>
        context.calls.recordUncertain(context.session.ticket.id, cut),
});

/** What `haumea_code` and `haumea_run_script` are built on, for this session. */
const scriptHost = (context: HostToolContext): ScriptHost => ({
    session: context.session,
    hooks: context.hooks,
    tools: context.tools,
    record: record(context),
    wasm: context.wasm,
    settings: context.config.code,
});

/** Build delegation with this session's tools, hooks, model and loaded helper kinds. */
export const delegateFor = (
    context: HostToolContext,
    hostTools: ReadonlySet<string>
) =>
    delegateTool({
        agents: context.agents,
        session: context.session,
        hooks: context.hooks,
        tools: context.tools,
        journal: context.journal,
        hostTools,
        uncertain: (cut) =>
            context.calls.recordUncertain(context.session.ticket.id, cut),
        model: context.llm.worker,
        settings: context.config.delegate,
        maxResultChars: context.config.maxResultChars,
    });

/** The host tools of the Ticket application, by family. */
export const hostTools: HostToolCatalog<HostToolContext> = hostToolCatalog([
    {
        execution: { [SKILL_TOOL]: "direct" },
        build: ({ skills }) => skillTools(skills),
    },
    {
        execution: { [REPORT_TOOL]: "direct" },
        build: ({ session, calls, journal }) => [
            reportTool(session, calls, journal, hostTools.names),
        ],
    },
    {
        execution: {
            [THREAD_TOOL]: "direct",
            [HANDBACK_TOOL]: "transaction",
            [UNRELATED_TOOL]: "transaction",
            [FOLLOW_TOOL]: "transaction",
        },
        build: ({ session, calls, store }) =>
            threadTools(session, calls, store),
    },
    {
        execution: {
            [WATCH_TOOL]: "transaction",
            [WATCH_CANCEL_TOOL]: "transaction",
        },
        build: ({ session, calls, tools, guard }) =>
            watchTools(session, calls, tools, guard, hostTools.names),
    },
    {
        execution: {
            [SCHEDULE_TOOL]: "transaction",
            [SCHEDULES_TOOL]: "direct",
            [SCHEDULE_CANCEL_TOOL]: "transaction",
        },
        build: ({ session, book }) => scheduleTools(session, book),
    },
    {
        execution: { [CODE_TOOL]: "direct" },
        build: (context) => [codeTool(scriptHost(context))],
    },
    {
        execution: { [RUN_SCRIPT_TOOL]: "direct" },
        build: (context) => [
            scriptTool({ ...scriptHost(context), scripts: context.stored }),
        ],
    },
    {
        execution: { [DELEGATE_TOOL]: "direct" },
        build: (context) => [delegateFor(context, hostTools.names)],
    },
    {
        execution: { [REACH_OUT_TOOL]: "direct" },
        build: (context) =>
            reachOutTools({
                session: context.session,
                hooks: context.hooks,
                destinations: context.destinations,
                journal: context.journal,
                outbox: context.outbox,
                calls: context.calls,
            }),
    },
    {
        execution: { [REMEMBER_TOOL]: "direct", [FORGET_TOOL]: "direct" },
        build: (context) =>
            mayLearn(context.policy, context.session.ticket)
                ? lessonTools({
                      session: context.session,
                      hooks: context.hooks,
                      lessons: context.lessons,
                      owned: context.calls.owned,
                  })
                : [],
    },
]);
