// The dashboard's API (`packages/core/src/admin/api.ts` and `packages/core/src/admin/ask.ts` of haumea): the shapes it answers, and the calls.
export type WaitsOn = "person" | "worker" | "event" | "none";

export interface Waiting {
    on: WaitsOn;
    action: string;
}

export interface Activity {
    assignmentId: string;
    running: boolean;
    lastProgressAt: number;
    tool?: { name: string; since: number };
}

export interface TicketRow {
    id: string;
    title: string;
    open: boolean;
    waiting: Waiting;
    strength: string;
    actor: string;
    threads: string[];
    started?: string;
    ended?: { by: string; outcome: string; at: string };
    assignments: number;
    assignment?: string;
    latest?: { state: string; at: string; text: string };
    uncertain: number;
    repairs: number;
    watches: number;
    activity?: Activity;
}

export interface Health {
    state: "ok" | "degraded" | "error";
    detail: string;
    since: number;
}

export interface QueueSummary {
    waiting: number;
    failing: number;
    parked: number;
    lastError: string;
}

export interface OutboundMessage {
    id: string;
    channel: { source: string; address: string };
    text: string;
    purpose: string;
    ticketId?: string;
}

export interface StuckMessage {
    message: OutboundMessage;
    state: string;
    attempts: number;
    error: string;
}

export interface ApprovalRequest {
    id: string;
    ticketId: string;
    tool: string;
    summary: string;
}

export interface Overview {
    now: number;
    policy: { mode: string; version: string };
    health: Record<string, Health>;
    needsPerson: TicketRow[];
    approvals: ApprovalRequest[];
    uncertain: TicketRow[];
    stuckMessages: StuckMessage[];
    effects: Record<string, QueueSummary>;
    counts: {
        open: number;
        person: number;
        worker: number;
        event: number;
        ended: number;
    };
}

export interface Report {
    state: string;
    text: string;
    at: string;
    evidence?: Evidence[];
    unchecked?: string;
}

/** One numbered reference of a result: the call, what it showed, and the words of its result that show it. */
export interface Evidence {
    callId: string;
    claim: string;
    quote?: string;
    tool?: string;
    args?: string;
}

/** The raw result of a cited call, as the Journal holds it. */
export interface CitedSource {
    tool: string;
    args: string;
    text: string;
    failed: boolean;
}

export interface Trigger {
    id: string;
    source: string;
    actor: { id: string; name?: string };
    text: string;
    at: string;
}

export interface Decision {
    id: string;
    triggerId: string;
    triggerIds?: string[];
    kind: string;
    reason: string;
    ticketId?: string;
    wouldAccept?: boolean;
    at: string;
}

export interface HistoryPart {
    type: string;
    text: string;
    id?: string;
    name?: string;
    failed?: boolean;
}

export interface HistoryMessage {
    role: string;
    parts: HistoryPart[];
}

export interface TicketDetail {
    error?: string;
    row: TicketRow;
    ticket: {
        id: string;
        title: string;
        mandate: {
            scope: string;
            strength: string;
            policyVersion: string;
            rules: string[];
            evidence?: string;
        };
        threads: string[];
        /** When retention removed the Ticket's transcript and tool results, if it did. */
        journalClearedAt?: string;
        reports: Report[];
        ended?: { by: string; outcome: string; at: string };
        assignments?: {
            id: string;
            state: string;
            createdAt: string;
            startedAt?: string;
            endedReason?: string;
        }[];
        uncertain?: {
            callId: string;
            tool: string;
            at: string;
            checkedAt?: string;
        }[];
    };
    triggers: Trigger[];
    decisions: Decision[];
    history: HistoryMessage[];
    /** The raw results of the calls that the Reports cite, by call id. */
    sources?: Record<string, CitedSource>;
}

export interface Effect {
    kind: string;
    key: string;
    attempts: number;
    due: number;
    error: string;
}

export interface AskState {
    enabled: boolean;
    source?: string;
    hint?: string;
}

export interface ConversationSummary {
    id: string;
    title: string;
    at: string;
    messages: number;
    open: number;
}

export interface ChatMessage {
    id: string;
    role: "person" | "haumea";
    at: number;
    text: string;
    purpose?: string;
    ticketId?: string;
    decision?: { kind: string; reason: string; ticketId?: string };
    approval?: { id: string; tool: string; summary: string; state: string };
}

export interface Conversation {
    id: string;
    messages: ChatMessage[];
    tickets: TicketRow[];
    evaluating: boolean;
    error?: string;
}

export interface Listed {
    id: string;
    name?: string;
}

export interface AdmissionRow {
    listedUnaddressed?: string;
    unlistedAddressed?: string;
    unlistedUnaddressed?: string;
}

export interface SourcePolicy {
    allowed: Listed[];
    bots: Listed[];
    admission: Record<string, AdmissionRow>;
}

export interface Rule {
    id: string;
    name: string;
    enabled: boolean;
    instruction: string;
    tools?: string[];
    when?: {
        source?: string | string[];
        row?: string | string[];
        signal?: string;
        meta?: Record<string, string>;
    };
}

export interface ToolRule {
    tool: string;
    args?: Record<string, string>;
    tier: string;
}

export interface ToolTierView {
    tier: string;
    rule?: string;
    when?: Record<string, string>;
}

/** The Policy: the accept mode, the rules, each Source's part, and the tool rules in their order. */
export interface PolicyConfig {
    mode: string;
    rules: Rule[];
    sources: Record<string, SourcePolicy>;
    tools: ToolRule[];
}

/** One saved revision of the Policy. */
export interface PolicyRevision {
    revision: number;
    version: string;
    by: string;
    at: number;
    policy: PolicyConfig;
}

/** The Policy in force, the version of the config file's Policy, and the newest revisions. */
export interface PolicyState extends PolicyRevision {
    fileVersion: string;
    history: PolicyRevision[];
}

export interface Settings {
    file: string;
    policy: PolicyConfig & { version: string };
    sources: {
        id: string;
        kind: string;
        enabled: boolean;
        receives: boolean;
        intake: boolean;
        answers: boolean;
        notes: string;
        inPolicy: boolean;
    }[];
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
    mcp: { name: string; reach: string; tools: number }[];
    tools: {
        name: string;
        description: string;
        readOnly: boolean;
        tiers: ToolTierView[];
    }[];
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
    prompts: { name: string; file: string; text: string }[];
}

/** One thing haumea did: a Decision about a message, a Report of a Ticket, or a Ticket's end. */
export interface ActivityEntry {
    id: string;
    at: number;
    kind: "decision" | "report" | "ended";
    state: string;
    title: string;
    text: string;
    actor?: string;
    source?: string;
    ticketId?: string;
}

export interface UsageCount {
    calls: number;
    failed: number;
    inputTokens: number;
    cachedTokens: number;
    outputTokens: number;
}

/** The model requests since haumea started, in all, by model role, and by minute. */
export interface Usage {
    since: number;
    total: UsageCount;
    models: Record<string, UsageCount>;
    minutes: (UsageCount & { at: number })[];
}

export interface Done {
    done: boolean;
    /** A save of the Policy that another save came before. */
    conflict?: boolean;
    revision?: number;
    /** The id of the Trigger a sent message became. */
    id?: string;
    why?: string;
    error?: string;
}

const read = async <T>(path: string): Promise<T> => {
    const response = await fetch(path);

    if (!response.ok) throw new Error(`haumea answered ${response.status}`);

    // SAFETY: the page and haumea's dashboard API are one build; each path answers the shape its caller names.
    return (await response.json()) as T;
};

const act = async (
    path: string,
    body: Readonly<Record<string, string | number | PolicyConfig>> = {}
): Promise<Done> => {
    const response = await fetch(path, {
        method: "POST",
        // The dashboard refuses an action without this header: a page of another site cannot set it.
        headers: { "x-haumea-admin": "1", "content-type": "application/json" },
        body: JSON.stringify(body),
    });

    // SAFETY: every action of the dashboard API answers `Done` (`outcome` in `packages/core/src/admin/route.ts`).
    return (await response.json()) as Done;
};

/** A fact haumea keeps from one Ticket for the Tickets after it. */
export interface Lesson {
    id: string;
    text: string;
    source: string;
    ticketId: string;
    by: string;
    at: number;
}

export interface LessonsState {
    lessons: Lesson[];
    limit: number;
}

const q = encodeURIComponent;

export const api = {
    overview: () => read<Overview>("/api/overview"),
    tickets: (state: "open" | "ended") =>
        read<TicketRow[]>(`/api/tickets?state=${state}`),
    ticket: (id: string) => read<TicketDetail>(`/api/ticket?id=${q(id)}`),
    activity: () => read<ActivityEntry[]>("/api/activity"),
    usage: () => read<Usage>("/api/usage"),
    effects: () => read<Effect[]>("/api/effects"),
    messages: () => read<StuckMessage[]>("/api/messages"),
    settings: () => read<Settings>("/api/settings"),
    policy: () => read<PolicyState>("/api/policy"),
    savePolicy: (policy: PolicyConfig, base: number) =>
        act("/api/policy", { policy, base }),
    lessons: () => read<LessonsState>("/api/lessons"),
    removeLesson: (id: string) => act(`/api/lesson/remove?id=${q(id)}`),
    ask: () => read<AskState>("/api/ask"),
    conversations: () => read<ConversationSummary[]>("/api/ask/conversations"),
    conversation: (id: string) =>
        read<Conversation>(`/api/ask/conversation?id=${q(id)}`),
    send: (id: string, text: string) =>
        act(`/api/ask/send?id=${q(id)}`, { text }),
    answer: (id: string, approvalId: string, verdict: "approve" | "deny") =>
        act(`/api/ask/approval?id=${q(id)}`, { approvalId, verdict }),
    stop: (id: string) =>
        act(`/api/ticket/stop?id=${q(id)}`, {
            reason: "stopped by the operator",
        }),
    retry: (id: string) => act(`/api/ticket/retry?id=${q(id)}`),
    status: (id: string) => act(`/api/ticket/status?id=${q(id)}`),
    note: (id: string, text: string) =>
        act(`/api/ticket/note?id=${q(id)}`, { text }),
    checked: (id: string, call: string) =>
        act(`/api/ticket/uncertain/checked?id=${q(id)}&call=${q(call)}`),
    unpark: () => act("/api/effects/unpark"),
};
