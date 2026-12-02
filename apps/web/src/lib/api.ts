// Owns the dashboard API calls and their public contracts.

import {
    type Facets,
    type FindQuery,
    type FoundPage,
    type TicketRow,
    type TicketDetail,
} from "@/lib/api/tickets";
import {
    type StuckMessage,
    type Overview,
    type Effect,
    type ActivityEntry,
    type Usage,
    type Outcome,
} from "@/lib/api/overview";
import {
    type AskState,
    type ConversationSummary,
    type Conversation,
} from "@/lib/api/conversations";
import { type PolicyConfig, type PolicyState } from "@/lib/api/policy";
import { type Settings, type LessonsState } from "@/lib/api/settings";
import { read, act } from "@/lib/api/request";
import { type PluginView } from "@/lib/api/plugins";
import { type RecoveryState } from "@/lib/api/recovery";
import { claimedName } from "@/lib/identity";

const q = encodeURIComponent;

/** The query string of the values that are set, in the order of the keys. */
const queryOf = (values: FindQuery): string => {
    const set = Object.entries(values).flatMap(([name, value]) =>
        value === undefined || value === ""
            ? []
            : [`${name}=${q(String(value))}`]
    );

    return set.length === 0 ? "" : `?${set.join("&")}`;
};

/** Calls the dashboard read and action endpoints. */
export const api = {
    overview: () => read<Overview>("/api/overview"),
    /** The open Tickets, or the newest ended ones: 100 of them, or `limit` when the list asked for more. */
    tickets: (state: "open" | "ended", limit?: number) =>
        read<TicketRow[]>(
            `/api/tickets?state=${state}${limit === undefined ? "" : `&limit=${limit}`}`
        ),
    /** One page of the search of Work: every Ticket, open and ended, that fits the query. */
    findTickets: (query: FindQuery) =>
        read<FoundPage>(`/api/tickets/find${queryOf(query)}`),
    ticketFacets: () => read<Facets>("/api/tickets/facets"),
    outcomes: () => read<Outcome[]>("/api/outcomes"),
    ticket: (id: string) => read<TicketDetail>(`/api/ticket?id=${q(id)}`),
    activity: () => read<ActivityEntry[]>("/api/activity"),
    usage: () => read<Usage>("/api/usage"),
    effects: () => read<Effect[]>("/api/effects"),
    messages: () => read<StuckMessage[]>("/api/messages"),
    settings: () => read<Settings>("/api/settings"),
    plugins: () => read<PluginView[]>("/api/plugins"),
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
    /**
     * Answers an Approval. `reason` is why a person denies, for the agent to read. The name this browser's
     * person gave themselves goes with the answer, as a claim.
     */
    answer: (
        id: string,
        approvalId: string,
        verdict: "approve" | "deny",
        reason = ""
    ) =>
        act(
            `/api/ask/approval?id=${q(id)}`,
            Object.fromEntries(
                Object.entries({
                    approvalId,
                    verdict,
                    reason: reason.trim(),
                    name: claimedName(),
                }).filter(([, value]) => value !== "")
            )
        ),
    dismiss: (decisionId: string) =>
        act(`/api/decision/dismiss?id=${q(decisionId)}`),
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
    reevaluate: (triggerId: string) =>
        act(`/api/trigger/reevaluate?id=${q(triggerId)}`),
    unpark: () => act("/api/effects/unpark"),
    recovery: () => read<RecoveryState>("/api/recovery"),
    retryEffect: (kind: string, key: string) =>
        act(`/api/effect/retry?kind=${q(kind)}&key=${q(key)}`),
    /** Remove a Lesson so that `restoreLesson` can bring it back. */
    setLessonAside: (id: string) => act(`/api/lesson/set-aside?id=${q(id)}`),
    restoreLesson: (id: string) => act(`/api/lesson/restore?id=${q(id)}`),
};

/** Exports the Ticket contracts. */
export type {
    WaitsOn,
    Waiting,
    Activity,
    TicketRow,
    Report,
    Evidence,
    CitedSource,
    Trigger,
    Decision,
    HistoryPart,
    HistoryMessage,
    TicketDetail,
    ApprovalView,
    CallRecord,
    CallApproval,
    Authorization,
    FoundPage,
    Facets,
    FindQuery,
    Span,
    Stop,
} from "@/lib/api/tickets";

/** Exports the overview, activity and usage contracts. */
export type {
    Health,
    QueueSummary,
    OutboundMessage,
    StuckMessage,
    ApprovalRequest,
    Overview,
    Effect,
    ActivityEntry,
    UsageCount,
    Usage,
    DecisionNeeded,
    Outcome,
} from "@/lib/api/overview";

/** Exports the conversations contracts. */
export type {
    AskState,
    ConversationSummary,
    ChatMessage,
    Conversation,
} from "@/lib/api/conversations";

/** Exports the policy contracts. */
export type {
    Listed,
    AdmissionRow,
    SourcePolicy,
    Rule,
    ToolRule,
    ToolTierView,
    PolicyConfig,
    PolicyRevision,
    PolicyState,
} from "@/lib/api/policy";

/** Exports the settings and lessons contracts. */
export type { Settings, Lesson, LessonsState } from "@/lib/api/settings";

/** Exports the request contracts. */
export type { Done } from "@/lib/api/request";
