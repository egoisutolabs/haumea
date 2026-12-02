// Owns the contracts of what Settings reads apart from the Policy: the running configuration and the Lessons.
import { type ToolTierView, type PolicyConfig } from "@/lib/api/policy";

/** One setting of a Source or of a plugin as the config has it: a secret is `env:NAME`, never its value. */
export interface SettingView {
    name: string;
    value: string;
    /** The environment variable the config names for it. It is set: haumea does not start without it. */
    env?: string;
}

/** One argument of a tool, from its JSON Schema. */
export interface ToolArgument {
    name: string;
    /** `text`, `number`, `true or false`, `list`, `object`, or `any value`. */
    type: string;
    required: boolean;
    /** The only values it may have, when the schema names them. */
    values?: unknown[];
    description?: string;
}

/** One rule that can decide a call of a tool, with its number in the Policy's tool rules. */
export interface DecidingRule {
    number: number;
    pattern: string;
    tier: string;
    when?: Record<string, string>;
}

/** One tool an agent could call. The fields after `tiers` are absent in an answer of an older haumea. */
export interface ToolView {
    name: string;
    description: string;
    readOnly: boolean;
    tiers: ToolTierView[];
    /** The tool server or the plugin it comes from. */
    from?: { kind: "server" | "plugin"; name: string };
    /** The whole description. */
    text?: string;
    /** How the Policy decides a call, in words, as `haumea tools` says it. */
    policy?: string;
    /** The rules that can decide a call, in the order the Policy tries them. */
    rules?: DecidingRule[];
    /** No rule decides every call: a call that fits none does not run. */
    open?: boolean;
    arguments?: ToolArgument[];
    /** One line to type in Ask with the offline model. */
    example?: string;
}

/** One configured Source. The fields after `inPolicy` are absent in an answer of an older haumea. */
export interface SourceView {
    id: string;
    kind: string;
    enabled: boolean;
    receives: boolean;
    intake: boolean;
    answers: boolean;
    notes: string;
    inPolicy: boolean;
    /** The path it receives on, and the address of that path on haumea's own computer. */
    route?: string;
    url?: string;
    /** How many people may ask on it and how many machines may send to it, under the Policy. */
    people?: number;
    machines?: number;
    /** When haumea last judged a message of it (an ISO time), among the newest Decisions. */
    lastEvent?: string;
    /** The error of the newest message to it that did not go out. */
    lastError?: string;
    settings?: SettingView[];
}

/** Where a value of the config comes from: the file has it, or it is haumea's default. */
export interface ValueOrigin {
    written: boolean;
    /** The environment variable the file reads it from. */
    env?: string;
}

/** Describes the running configuration shown by Settings. */
export interface Settings {
    /** The config file haumea read at start. */
    file: string;
    /** The same path with the home directory as `~`. */
    fileShort?: string;
    policy: PolicyConfig & { version: string };
    sources: SourceView[];
    models: { endpoint: string; worker: string; assessor: string };
    assessment: Record<string, string | number>;
    agents: {
        maxWorkers: number;
        maxTurns: number;
        maxResultChars: number;
        compactAtTokens: number;
        keepTokens: number;
        code: Record<string, number>;
    };
    runtime: { port: number; adminPort: number; state: string };
    /** `problem`: why the server's tools are not there, when it did not connect. */
    mcp: { name: string; reach: string; tools: number; problem?: string }[];
    tools: ToolView[];
    /** Where each value of Models and limits comes from, by its key in the config file. */
    origins?: Record<string, ValueOrigin>;
    services: {
        name: string;
        description?: string;
        repo?: string;
        owners?: string[];
    }[];
    schedules: {
        id: string;
        cron: string;
        tz?: string;
        text: string;
        rule?: string;
    }[];
    scripts: { name: string; description: string }[];
    prompts: {
        name: string;
        file: string;
        /** The file with the home directory as `~`. */
        fileShort?: string;
        /** The key of the config file that names the file. */
        key?: string;
        text: string;
    }[];
}

/** A fact haumea keeps from one Ticket for the Tickets after it. */
export interface Lesson {
    id: string;
    text: string;
    source: string;
    ticketId: string;
    by: string;
    at: number;
}

/** Includes saved lessons and their retention limit. */
export interface LessonsState {
    lessons: Lesson[];
    limit: number;
}
