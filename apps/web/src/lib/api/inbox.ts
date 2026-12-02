// Owns the contracts of the operator's inbox (`packages/core/src/admin/attention.ts` and `person/reason.ts` of
// haumea): why a piece of work or a message waits for a person as a typed fact, the ranked entries, the state of
// the judging of new messages, and the steps of a first setup.
import { type Need } from "@/lib/api/answers";
import { type TicketRow } from "@/lib/api/tickets";

/** Why something waits for a person. */
export type WaitKind =
    | "approval"
    | "question"
    | "confirm-result"
    | "failed-tool"
    | "failed-run"
    | "refused-by-policy"
    | "denied-by-person"
    | "approval-lost"
    | "unknown-outcome"
    | "not-judged";

/** How the inbox ranks an entry: what failed, a decision that waits too long, a decision. */
export type WaitGroup = "failed" | "late" | "decision";

/** What a person can do about an entry. */
export type WaitAction =
    | "approve"
    | "deny"
    | "answer"
    | "retry"
    | "stop"
    | "check"
    | "open-policy"
    | "judge-again"
    | "dismiss";

/** Why one piece of work, or one message, waits for a person. */
export interface WaitReason {
    kind: WaitKind;
    group: WaitGroup;
    /** What happened, in haumea's sentence. */
    said: string;
    /** What the agent or the tool said itself, whole. */
    detail?: string;
    /** Since when it waits, in epoch milliseconds. */
    since: number;
    late: boolean;
    actions: WaitAction[];
    tool?: string;
    callId?: string;
}

/** One entry of the inbox. */
export interface InboxItem {
    id: string;
    type: "work" | "message";
    reason: WaitReason;
    title: string;
    request?: string;
    actor?: string;
    source?: string;
    row?: TicketRow;
    need?: Need;
    triggerId?: string;
    decisionId?: string;
}

/** How many entries the inbox holds. `decisions` includes the late ones. */
export interface InboxCounts {
    failed: number;
    decisions: number;
    late: number;
    total: number;
}

/** How the judging of new messages is. */
export interface Judging {
    state: "ok" | "slow" | "failing";
    waiting: number;
    oldestAt?: number;
    failed?: { at: number; why: string; triggerId: string };
    said: string;
}

/** One step of a first setup. */
export interface SetupStep {
    id: "model" | "source" | "tools";
    done: boolean;
    title: string;
    said: string;
    command?: string;
    place: string[];
    placeLabel: string;
}
