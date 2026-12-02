// The operator's inbox of the dashboard's Overview: each piece of work that needs a person's decision, one time,
// and the recent outcomes with one row for each piece of work. Both only read, and both are plain data.
import { Effect } from "effect";
import type { ApprovalRequest } from "../core/approvals.ts";
import type { Decision } from "../core/models/decision.ts";
import type { Trigger } from "../core/models/trigger.ts";
import { refusalSentence } from "../core/policy/reasons.ts";
import type { Store } from "../core/ports.ts";
import { judgingEntry, unavailableText } from "./activity.ts";
import { newestOfEach } from "./attention.ts";
import { type PolicySection, policySection } from "./policy-section.ts";
import type { WaitReason } from "./person/reason.ts";
import type { DecidingRule } from "./tools.ts";
import type { TicketRow } from "./views.ts";

// What needs a decision.

/** An Approval as a page shows it, with where the dashboard can answer it. */
export interface ApprovalView {
    readonly id: string;
    readonly ticketId: string;
    readonly tool: string;
    /** A short summary of the call's arguments. */
    readonly summary: string;
    /**
     * The conversation of Ask where the request was posted. The dashboard answers an Approval only there
     * (`POST /api/ask/approval?id=<conversation>`). Absent: the request was posted elsewhere, such as a team chat.
     */
    readonly conversation?: string;
    /** The Sources of the other conversations where the request was posted. */
    readonly elsewhere: ReadonlyArray<string>;
    /** The id of the call that asks. */
    readonly callId?: string | undefined;
    /** The first line of the tool's own description. Absent for a tool that is not connected now. */
    readonly description?: string | undefined;
    /** The tool's own claim that it only reads. haumea does not check the claim. */
    readonly readOnly?: boolean | undefined;
    /** The arguments in full, as JSON. */
    readonly args?: string | undefined;
    /** What the agent wrote before the call, when it wrote something: its own reason. */
    readonly why?: string | undefined;
    /** The tool permission of the Policy that makes the call ask. */
    readonly rule?: DecidingRule | undefined;
    /** When the Approval was asked, in epoch milliseconds. */
    readonly askedAt?: number | undefined;
    /** Who the work is for, and through which Source it came. */
    readonly askedBy?:
        | {
              readonly name: string;
              readonly source: string;
              readonly explicit: boolean;
          }
        | undefined;
}

/** The view of a pending Approval. `console` is the id of the console Source, when the config has one. */
export const approvalView = (
    request: ApprovalRequest,
    console: string | undefined
): ApprovalView => {
    const here = request.channels.find((channel) => channel.source === console);

    const view = {
        id: request.id,
        ticketId: request.ticketId,
        tool: request.tool,
        summary: request.summary,
        elsewhere: [
            ...new Set(
                request.channels
                    .filter((channel) => channel.source !== console)
                    .map((channel) => channel.source)
            ),
        ],
    };

    return here === undefined ? view : { ...view, conversation: here.address };
};

/** One piece of work that needs a person: its Ticket's row, and the Approval it waits for when there is one. */
export interface DecisionNeeded {
    readonly row: TicketRow;
    readonly approval?: ApprovalView;
}

/**
 * The work that needs a person's decision, each Ticket one time, in the order of `rows`: a Ticket that waits for
 * a person, and a Ticket with a call whose outcome nobody checked. A Ticket that waits for an Approval is one
 * entry with that Approval, not two.
 */
export const decisionsNeeded = (
    rows: ReadonlyArray<TicketRow>,
    pending: ReadonlyArray<ApprovalRequest>,
    console: string | undefined
): ReadonlyArray<DecisionNeeded> => {
    const seen = new Set<string>();

    return rows.flatMap((row) => {
        if (
            seen.has(row.id) ||
            (row.waiting.on !== "person" && row.uncertain === 0)
        )
            return [];

        seen.add(row.id);

        const request = pending.find((entry) => entry.ticketId === row.id);

        return [
            request === undefined
                ? { row }
                : { row, approval: approvalView(request, console) },
        ];
    });
};

// The recent outcomes.

/**
 * One row of the recent outcomes: a piece of work with its latest state, or a message that started no work. The
 * page reads the word of `state` in the family `family` (its one mapping of state words).
 */
export interface Outcome {
    /** The Ticket's id, or the id of the Decision or the Trigger of a message without work. */
    readonly id: string;
    /** When the row last changed, in epoch milliseconds. */
    readonly at: number;
    readonly kind: "work" | "message";
    readonly family: "ended" | "report" | "waits" | "decision" | "judging";
    readonly state: string;
    readonly title: string;
    /** For work a person asked for: the person's own words. */
    readonly request?: string | undefined;
    /** The latest Report of the work, or why the message started no work, as a sentence. */
    readonly text: string;
    readonly actor?: string | undefined;
    readonly source?: string | undefined;
    readonly ticketId?: string | undefined;
    /** The message of a Decision: what a person names to have it judged again. */
    readonly triggerId?: string | undefined;
    /** The Policy's code of a refusal. `text` is its sentence. */
    readonly code?: string | undefined;
    /** The section of the Policy page that decides the refusal. */
    readonly policy?: PolicySection | undefined;
    /** What the model said about the message, when the Policy decided otherwise. */
    readonly assessed?: string | undefined;
    /** For work that took more than one request: how many, and the words of the newest one. */
    readonly requests?: number | undefined;
    readonly lastRequest?: string | undefined;
    /** For work that waits for a person: why, as a typed fact. The row's word and tone follow it. */
    readonly reason?: WaitReason | undefined;
}

/** How many rows one answer holds, and the most characters of one text. */
export const OUTCOMES_SHOWN = 40;

const TEXT_CHARS = 280;

const cut = (text: string): string =>
    text.length <= TEXT_CHARS ? text : `${text.slice(0, TEXT_CHARS)}…`;

const time = (at: string | undefined): number => {
    const parsed = Date.parse(at ?? "");

    return Number.isNaN(parsed) ? 0 : parsed;
};

/** One piece of work as a row: its end, or else its latest Report, or else who acts next. */
export const workOutcome = (row: TicketRow): Outcome => {
    const state =
        row.ended === undefined
            ? row.latest === undefined
                ? { family: "waits" as const, state: row.waiting.on }
                : { family: "report" as const, state: row.latest.state }
            : { family: "ended" as const, state: row.ended.outcome };

    return {
        id: row.id,
        at: time(row.ended?.at ?? row.latest?.at ?? row.started),
        kind: "work",
        ...state,
        title: row.title,
        request: row.request,
        text: row.latest === undefined ? "" : cut(row.latest.text),
        actor: row.actor,
        source: row.source,
        ticketId: row.id,
        requests: row.requests,
        lastRequest: row.lastRequest,
        reason: row.reason,
    };
};

/** A Decision that started no work, as a row: what was decided, and why in a sentence. */
export const messageOutcome = (
    decision: Decision,
    trigger: Trigger | undefined
): Outcome => {
    const said = refusalSentence(decision.reason, trigger, decision.detail);

    const row: Outcome = {
        id: decision.id,
        at: time(decision.at),
        kind: "message",
        family: "decision",
        state: decision.kind,
        title: cut(trigger?.text ?? decision.triggerId),
        text:
            decision.kind === "unavailable"
                ? unavailableText(cut(decision.reason))
                : (said ?? cut(decision.reason)),
        actor: trigger?.actor.name ?? trigger?.actor.id,
        source: trigger?.source,
        triggerId: decision.triggerId,
        assessed: decision.assessed?.reason,
    };

    return said === undefined
        ? row
        : {
              ...row,
              code: decision.reason,
              policy: policySection(decision.reason),
          };
};

const newestFirst = (left: Outcome, right: Outcome) => right.at - left.at;

/**
 * The recent outcomes, newest first, one row for each piece of work: a Ticket shows one time with its latest
 * state, and the Decision that opened it or added to it is not a row of its own. A message that started no work
 * (ignored, not judged, a stop that was refused) is a row with the reason. `rows` are the Tickets to show.
 */
export const recentOutcomes = (
    store: Store["Service"],
    rows: ReadonlyArray<TicketRow>
) =>
    Effect.gen(function* () {
        // The messages between a Source's answer and their Decision: the Thread records name them.
        const waiting = (yield* store.activeThreads).flatMap((thread) =>
            (["evaluating", "queued"] as const).flatMap((state) =>
                (thread[state] ?? []).map((id) => ({ id, state }))
            )
        );

        const waits = new Set(waiting.map((entry) => entry.id));

        // One row for each message: its newest Decision. A message that is judged again now shows as being
        // judged, and its older "not judged" row gives way.
        const decisions = newestOfEach(
            yield* store.recentDecisions(OUTCOMES_SHOWN)
        ).filter(
            (decision) =>
                decision.ticketId === undefined &&
                decision.dismissed !== true &&
                !waits.has(decision.triggerId)
        );

        const messages = yield* Effect.forEach(decisions, (decision) =>
            Effect.map(store.trigger(decision.triggerId), (trigger) =>
                messageOutcome(decision, trigger)
            )
        );

        const judging = yield* Effect.forEach(
            waiting.slice(-OUTCOMES_SHOWN),
            ({ id, state }) =>
                Effect.map(store.trigger(id), (trigger): Outcome[] => {
                    if (trigger === undefined) return [];

                    const entry = judgingEntry(trigger, state);

                    return [
                        {
                            id: entry.id,
                            at: entry.at,
                            kind: "message",
                            family: "judging",
                            state,
                            title: entry.title,
                            text: entry.text,
                            actor: entry.actor,
                            source: entry.source,
                            triggerId: trigger.id,
                        },
                    ];
                })
        );

        return [...judging.flat(), ...messages, ...rows.map(workOutcome)]
            .sort(newestFirst)
            .slice(0, OUTCOMES_SHOWN);
    });
