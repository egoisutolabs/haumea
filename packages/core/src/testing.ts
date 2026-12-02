// The kit for testing a plugin without starting the host. It is one API: every helper returns an Effect, which
// runs in the test's own fiber, so a `TestClock`, a fake `HttpClient` and a Layer in place of the plugin's own
// work the way they do for any Effect. Three ways to run a test's Effect: `effectTest` under `node:test` (what
// `haumea plugin test` runs), `it.effect` of `@effect/vitest` under Vitest, and `run` for a plain `await`.
export {
    effectTest,
    passingTime,
    readNotes,
    run,
    runTool,
    startPlugin,
    type StartOptions,
    type TestOptions,
} from "./plugins/testing/run.ts";

/** A stand-in for the host's HTTP client: each request goes to a function of the test, and is kept. */
export { fakeHttp } from "./plugins/testing/http.ts";

export {
    pluginLoaded as loadPlugin,
    pluginSetLoaded as loadPluginSet,
    type LoadOptions,
    type PluginGiven,
} from "./plugins/testing/load.ts";

/** Stand-in tools: a tool by name with a canned answer, for a guard that is tested without the real tool. */
export type { StandInTool } from "./plugins/testing/stand-in.ts";

/** Read a skill's text as an agent reads it. */
export { skillRead as readSkill } from "./plugins/testing/skill.ts";

/** Ask a plugin's custom model one question as the host does. */
export {
    modelAsked as askModel,
    type AskModelRequest,
} from "./plugins/testing/model.ts";

export {
    sourceInstanceOf as sourceInstance,
    sourcePolled as pollSource,
    sourcePosted as postSource,
    sourceSent as sendSource,
    type PollResult,
    type SendResult,
    type SourceApproval,
    type SourceInstanceView,
    type SourceRequest,
    type SourceResponse,
} from "./plugins/testing/source.ts";

export {
    activityNotified as notifyActivity,
    callGuarded as guardToolCall,
    commandRun as runCommand,
    hooksAsked as checkToolCall,
    toolCalled as callTool,
    type GuardToolCall,
    type GuardToolResult,
    type HookVerdict,
    type TestedPlugins,
    type ToolCallInput,
} from "./plugins/testing/calls.ts";

export {
    DisplayFault,
    panelRendered as renderPanel,
    statusRead as readStatus,
} from "./plugins/testing/display.ts";

/** The rule model of `haumea ask --offline`: a custom model for both roles that calls no network. */
export { offlineModel } from "./plugins/testing/offline-model.ts";

export type { LoadedPlugin } from "./plugins/loaded.ts";

export type { Plugin } from "./plugins/api.ts";

export type { ToolCallEvent } from "./plugins/hooks.ts";

export {
    ticketRun as runTicket,
    type RunTicketOptions,
    type TicketCall,
    type TicketCut,
    type TicketInvocation,
    type TicketRefusal,
    type TicketRun,
    type TicketScript,
    type TicketTurn,
} from "./plugins/testing/ticket.ts";

/** Settings supplied to a test load, keyed by plugin name. */
export type { PluginSettings } from "./plugins/settings.ts";

/** The result of a direct tool call, and the typed failure of a tool, as `runTool` fails with it. */
export type { ToolOutput } from "./agent/tool.ts";

export type { ToolFailure } from "./plugins/declared/tool.ts";
