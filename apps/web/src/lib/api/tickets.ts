// Owns the Ticket contracts: the rows of a list, a page of the search, the Reports, the history, the calls and
// the full Ticket of its page.

import { type CallStep, type Need } from "@/lib/api/answers";
import { type WaitReason } from "@/lib/api/inbox";
import { type DecidingRule } from "@/lib/api/settings";
import { type Json } from "@/lib/result-data";

// The dashboard's API (`packages/core/src/admin/api.ts` and `packages/core/src/admin/ask.ts` of haumea): the shapes it answers, and the calls.
/** Names who or what must act next for a Ticket. */
export type WaitsOn = "person" | "worker" | "event" | "none";

/** Describes the next actor and action of a Ticket. */
export interface Waiting {
    on: WaitsOn;
    action: string;
}

/** Describes a live assignment and its current tool call. */
export interface Activity {
    assignmentId: string;
    running: boolean;
    lastProgressAt: number;
    tool?: { name: string; since: number };
}

/** Summarizes a Ticket for dashboard lists. */
export interface TicketRow {
    id: string;
    title: string;
    open: boolean;
    waiting: Waiting;
    strength: string;
    actor: string;
    /** The Source whose message the work rests on. An answer of an older haumea has none. */
    source?: string;
    /** The person's own words that asked for the work, when a person asked. */
    request?: string;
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
    /** Which of a person's actions haumea would take now. An answer of an older haumea has none. */
    can?: { retry: boolean; status: boolean };
    /** How many requests the work took, and the words of the newest one when it took more than one. */
    requests?: number;
    lastRequest?: string;
    /** Why it waits for a person, as a typed fact. Absent: it waits for nobody. */
    reason?: WaitReason;
}

/** An Approval that waits, with where the dashboard can answer it. */
export interface ApprovalView {
    id: string;
    ticketId: string;
    tool: string;
    summary: string;
    /** The conversation of Ask where the dashboard answers it. Absent: it was asked elsewhere. */
    conversation?: string;
    /** The Sources of the other conversations where it was asked. */
    elsewhere: string[];
    callId?: string;
    /** The first line of the tool's own description. */
    description?: string;
    /** The tool's own claim that it only reads. haumea does not check it. */
    readOnly?: boolean;
    /** The arguments in full, as JSON. */
    args?: string;
    /** What the agent wrote before the call. */
    why?: string;
    /** The tool permission that makes the call ask. */
    rule?: DecidingRule;
    askedAt?: number;
    /** Who the work is for, and through which Source it came. */
    askedBy?: { name: string; source: string; explicit: boolean };
}

/** Records an agent result and its cited evidence. */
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

/** Describes an input received from a Source. */
export interface Trigger {
    id: string;
    source: string;
    actor: { id: string; name?: string };
    text: string;
    at: string;
}

/** Records how an input was judged. */
export interface Decision {
    id: string;
    triggerId: string;
    triggerIds?: string[];
    kind: string;
    /** The reason as haumea records it: a sentence, or the Policy's code of a refusal. */
    reason: string;
    /** The reason as a person reads it: the sentence of a code, with the command that changes it. */
    said?: string;
    ticketId?: string;
    wouldAccept?: boolean;
    /** What the model said, when the Policy decided otherwise. */
    assessed?: { outcome: string; reason: string };
    at: string;
}

/** Describes one text, call, or result in agent history. */
export interface HistoryPart {
    type: string;
    text: string;
    id?: string;
    name?: string;
    failed?: boolean;
    /** Who sent a message that the agent read, as the host named them. */
    from?: { kind: "person" | "event"; name: string; context: boolean };
}

/** Groups history parts under their speaker. */
export interface HistoryMessage {
    role: string;
    parts: HistoryPart[];
}

/** The Approval a call asked for (`CallApproval` of haumea). */
export interface CallApproval {
    id: string;
    state: "pending" | "approve" | "deny" | "expired" | "superseded";
    /** When it was asked and when it ended, in epoch milliseconds. */
    askedAt?: number;
    settledAt?: number;
    /** Who approved or denied it. */
    by?: string;
    /** The answer came from the dashboard, which has no sign-in: `by` is a name the person gave, unchecked. */
    claimed?: boolean;
    /** The Source the answer came through. */
    through?: string;
}

/** One span of the trace of a Ticket (`Span` of haumea). */
export interface Span {
    id: string;
    parent?: string;
    kind: "request" | "turn" | "call" | "wait" | "run" | "report";
    label: string;
    text?: string;
    state?: string;
    startedAt?: number;
    endedAt?: number;
    /** The times are those of what stands around the span: it has none of its own. */
    inferred?: boolean;
    callId?: string;
}

/** One stop of the story of a piece of work (`Stop` of haumea). */
export interface Stop {
    id: "asked" | "judged" | "calls" | "waited" | "result";
    word: string;
    detail?: string;
    at?: number;
    tone: "done" | "act" | "fault" | "live" | "quiet";
    span?: string;
}

/**
 * One tool call of a Ticket (`CallRecord` of haumea): the step, with when it ran, the tool permission that
 * decides it and the Approval that covered it. `unknown`: the call was cut, and nobody knows whether it had its
 * effect.
 */
export interface CallRecord extends Omit<CallStep, "state"> {
    state: CallStep["state"] | "unknown";
    /** In epoch milliseconds. An answer of an older haumea, and a call that did not run, has none. */
    startedAt?: number;
    endedAt?: number;
    /** The rule that decides such a call under the Policy as it is now. */
    rule?: DecidingRule;
    approval?: CallApproval;
    /** For a call with an unknown outcome: a person checked the system since. */
    checked?: boolean;
}

/** Why the work was allowed (`Authorization` of haumea). */
export interface Authorization {
    /** The reason in one or two sentences. */
    said: string;
    policyVersion: string;
    /** That Policy is still the one in force. */
    current: boolean;
    rules: string[];
    /** What the model said about the message that opened the work. */
    assessment?: string;
    /** The Decisions about this Ticket, and the other Decisions of its conversations. */
    own: Decision[];
    related: Decision[];
}

/** One page of the search of Work (`FoundPage` of haumea). */
export interface FoundPage {
    rows: TicketRow[];
    /** The cursor of the next page. Absent on the last one. */
    next?: string;
    /** How many pieces of work the search matches in each state. */
    counts: Record<"all" | "person" | "worker" | "event" | "ended", number> & {
        /** What failed: open work that waits because something went wrong, and ended work that failed. */
        failed?: number;
    };
}

/** What the filters of the search offer. */
export interface Facets {
    sources: string[];
    people: { id: string; name: string }[];
}

/** What a search of Work asks for. A value that is absent or empty is left out of the request. */
export interface FindQuery {
    q?: string | undefined;
    state?: string | undefined;
    source?: string | undefined;
    person?: string | undefined;
    /** How ended work came out, such as `failed`. */
    outcome?: string | undefined;
    /** In epoch milliseconds. */
    since?: number | undefined;
    until?: number | undefined;
    cursor?: string | undefined;
    limit?: number | undefined;
}

/** Includes the Ticket, its inputs, decisions, history, and cited sources. */
export interface TicketDetail {
    row: TicketRow;
    /** The Approval the Ticket waits for now. */
    approval?: ApprovalView;
    /** The conversation of Ask that the Ticket came from. */
    conversation?: string;
    /** What the work needs from a person now, with why. */
    need?: Need;
    /** The work in one line, and its trace as a tree on one time axis. */
    story?: Stop[];
    trace?: Span[];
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
    /** Why the work was allowed. An answer of an older haumea has none. */
    authorization?: Authorization;
    history: HistoryMessage[];
    /** The tool calls of the history, in their order. An answer of an older haumea has none. */
    calls?: CallRecord[];
    /** What the tools answered as structured data, by the call id of a result in the history. */
    resultData?: Record<string, Json>;
    /** The raw results of the calls that the Reports cite, by call id. */
    sources?: Record<string, CitedSource>;
}
