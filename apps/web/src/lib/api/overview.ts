// Owns the Overview contracts: background health, the durable queues, the activity feed and model usage.
import {
    type InboxCounts,
    type InboxItem,
    type Judging,
    type SetupStep,
    type WaitReason,
} from "@/lib/api/inbox";
import { type ApprovalView, type TicketRow } from "@/lib/api/tickets";

/** Describes the health of a background loop. */
export interface Health {
    state: "ok" | "degraded" | "error";
    detail: string;
    since: number;
}

/** Counts pending, failing, and parked work of one kind. */
export interface QueueSummary {
    waiting: number;
    failing: number;
    parked: number;
    lastError: string;
}

/** Describes a message waiting for delivery. */
export interface OutboundMessage {
    id: string;
    channel: { source: string; address: string };
    text: string;
    purpose: string;
    ticketId?: string;
}

/** Includes delivery attempts and the last delivery error. */
export interface StuckMessage {
    message: OutboundMessage;
    state: string;
    attempts: number;
    error: string;
}

/** Describes a tool call that needs a person to approve it. */
export interface ApprovalRequest {
    id: string;
    ticketId: string;
    tool: string;
    summary: string;
}

/** A part of the health board that does not work, as the Overview lists it under what needs a person. */
export interface PartInTrouble {
    kind: "part";
    name: string;
    state: "degraded" | "error";
    detail: string;
    since: number;
}

/** A Ticket that waits for a person. An answer of an older haumea has no `kind`. */
export type TicketInNeed = TicketRow & { kind?: "ticket" };

/** Summarizes work, approvals, queues, and background health. */
export interface Overview {
    now: number;
    policy: { mode: string; version: string };
    health: Record<string, Health>;
    /** What needs a person now: the parts that do not work, then the Tickets that wait for a person. */
    needsPerson: (PartInTrouble | TicketInNeed)[];
    approvals: ApprovalRequest[];
    uncertain: TicketRow[];
    /**
     * The work that needs a person's decision, each Ticket one time with its Approval. An answer of an older haumea
     * has none: `decisionsOf` makes the list from the rest.
     */
    decisions?: DecisionNeeded[];
    /** The same, ranked and typed, with the messages that were not judged. The counts are the page's counts. */
    inbox?: Inbox;
    /** How the judging of new messages is. */
    judging?: Judging;
    /** How many things there are to recover, each one time. */
    toRecover?: number;
    /** The three steps of a first setup. */
    setup?: SetupStep[];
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

/** Describes a pending effect and its retry state. */
export interface Effect {
    kind: string;
    key: string;
    attempts: number;
    due: number;
    error: string;
}

/** One thing haumea did: a Decision about a message, a Report of a Ticket, or a Ticket's end. */
export interface ActivityEntry {
    id: string;
    at: number;
    kind: "judging" | "decision" | "report" | "ended";
    state: string;
    title: string;
    text: string;
    actor?: string;
    source?: string;
    ticketId?: string;
    /** The message a Decision judged. */
    triggerId?: string;
    /** The Policy's code of a refusal, when the Decision's reason is one. `text` is its sentence. */
    code?: string;
    /** The section of the Policy page that decides the refusal. */
    policy?: "work" | "people";
    /** What the model said, when the Policy decided otherwise. */
    assessed?: string;
}

/** Counts requests, failures, and model tokens. */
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

/** One piece of work that needs a person: its row, and the Approval it waits for when there is one. */
export interface DecisionNeeded {
    row: TicketRow;
    approval?: ApprovalView;
}

/** One row of the recent outcomes: a piece of work with its latest state, or a message that started no work. */
export interface Outcome {
    id: string;
    at: number;
    kind: "work" | "message";
    /** The family of state words that `state` belongs to (`lib/words/states.ts`). */
    family: "ended" | "report" | "waits" | "decision" | "judging";
    state: string;
    title: string;
    /** For work a person asked for: the person's own words. */
    request?: string;
    /** The latest Report of the work, or why the message started no work. */
    text: string;
    actor?: string;
    source?: string;
    ticketId?: string;
    triggerId?: string;
    /** The Policy's code of a refusal. `text` is its sentence. */
    code?: string;
    /** The section of the Policy page that decides the refusal. */
    policy?: "work" | "people";
    /** What the model said, when the Policy decided otherwise. */
    assessed?: string;
    /** For work that took more than one request: how many, and the words of the newest one. */
    requests?: number;
    lastRequest?: string;
    /** For work that waits for a person: why. */
    reason?: WaitReason;
}

/** The inbox: its entries in their order, and how many there are of each kind. */
export interface Inbox {
    items: InboxItem[];
    counts: InboxCounts;
}

/** The entries of the inbox. An older haumea answers none: the page then makes them from `decisions`. */
export const inboxOf = (overview: Overview): Inbox => {
    if (overview.inbox !== undefined) return overview.inbox;

    const items = decisionsOf(overview).map(({ row, approval }): InboxItem => {
        const since = Date.parse(row.latest?.at ?? row.started ?? "") || 0;
        const unchecked = row.uncertain > 0 && row.waiting.on !== "person";

        const item: InboxItem = {
            id: row.id,
            type: "work",
            title: row.title,
            row,
            reason:
                approval !== undefined
                    ? {
                          kind: "approval",
                          group: "decision",
                          said: `The agent wants to run ${approval.tool} and asks first.`,
                          since,
                          late: false,
                          actions: ["approve", "deny"],
                          tool: approval.tool,
                      }
                    : unchecked
                      ? {
                            kind: "unknown-outcome",
                            group: "decision",
                            said: `${row.uncertain} tool call${row.uncertain === 1 ? "" : "s"} with an unknown outcome. Check the system before anyone repeats ${row.uncertain === 1 ? "it" : "them"}.`,
                            since,
                            late: false,
                            actions: ["check"],
                        }
                      : {
                            kind: "question",
                            group: "decision",
                            said: "This work waits for a person.",
                            since,
                            late: false,
                            actions: [],
                        },
        };

        if (row.request !== undefined) item.request = row.request;

        if (row.actor !== "") item.actor = row.actor;

        if (row.source !== undefined) item.source = row.source;

        return approval === undefined
            ? item
            : {
                  ...item,
                  need: {
                      kind: "approval",
                      key: approval.id,
                      ticketId: row.id,
                      title: row.title,
                      elsewhere: approval.elsewhere,
                      approval,
                      conversation: approval.conversation,
                  },
              };
    });

    return {
        items,
        counts: {
            failed: 0,
            decisions: items.length,
            late: 0,
            total: items.length,
        },
    };
};

/**
 * The work that needs a person's decision, each Ticket one time. haumea answers the list; for an older haumea it
 * is the Tickets that wait for a person and the ones with an unchecked call, without their Approvals.
 */
export const decisionsOf = (overview: Overview): DecisionNeeded[] => {
    if (overview.decisions !== undefined) return overview.decisions;

    const seen = new Set<string>();

    return [...ticketsInNeed(overview), ...overview.uncertain].flatMap(
        (row) => {
            if (seen.has(row.id)) return [];

            seen.add(row.id);

            return [{ row }];
        }
    );
};

/** The Tickets of `needsPerson`. The parts that do not work are on the health board too. */
export const ticketsInNeed = (overview: Overview): TicketRow[] =>
    overview.needsPerson.flatMap((entry) =>
        entry.kind === "part" ? [] : [entry]
    );
